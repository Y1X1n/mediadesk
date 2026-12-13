package api

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

type ResearchConfig struct {
	SearxngBaseURL string   `json:"searxngBaseUrl"`
	Order          []string `json:"order"`
	ChromiumEngine string   `json:"chromiumEngine"`
}

func defaultResearchConfig() ResearchConfig {
	return ResearchConfig{SearxngBaseURL: "", Order: []string{"chromium", "searxng"}, ChromiumEngine: "bing"}
}

func (s *Server) researchConfig() ResearchConfig {
	cfg := defaultResearchConfig()
	var stored ResearchConfig
	if ok, _ := s.Store.GetSetting("research.config", &stored); ok {
		if len(stored.Order) > 0 {
			cfg.Order = stored.Order
		}
		cfg.SearxngBaseURL = stored.SearxngBaseURL
		if stored.ChromiumEngine != "" {
			cfg.ChromiumEngine = stored.ChromiumEngine
		}
	}
	return cfg
}

type SearchResultItem struct {
	Title   string `json:"title"`
	URL     string `json:"url"`
	Snippet string `json:"snippet"`
	Source  string `json:"source"`
	Rank    int    `json:"rank"`
}

type SearchAttempt struct {
	Backend string `json:"backend"`
	OK      bool   `json:"ok"`
	Count   int    `json:"count"`
	Message string `json:"message"`
}

func clampSearchCount(count int) int {
	if count < 1 {
		return 1
	}
	if count > 20 {
		return 20
	}
	return count
}

func (s *Server) handleResearchConfig(w http.ResponseWriter, args []json.RawMessage) {
	writeOK(w, s.researchConfig())
}

func (s *Server) handleResearchSaveConfig(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	cfg := s.researchConfig()
	if v, ok := obj["searxngBaseUrl"]; ok {
		if str, ok := v.(string); ok {
			cfg.SearxngBaseURL = strings.TrimSpace(str)
		}
	}
	if v, ok := obj["chromiumEngine"].(string); ok && v != "" {
		cfg.ChromiumEngine = v
	}
	if arr, ok := obj["order"].([]any); ok && len(arr) > 0 {
		order := []string{}
		for _, item := range arr {
			if str, ok := item.(string); ok && (str == "chromium" || str == "searxng" || str == "deepseek") {
				order = append(order, str)
			}
		}
		if len(order) > 0 {
			cfg.Order = order
		}
	}
	if err := s.Store.SetSetting("research.config", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, cfg)
}

const researchUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"

func isLoopbackHostName(host string) bool {
	h := strings.ToLower(host)
	return h == "127.0.0.1" || h == "localhost" || h == "::1" || h == "[::1]"
}

func searchSearxng(baseURL, query string, count int) ([]SearchResultItem, error) {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		return nil, fmt.Errorf("未配置 SearXNG baseUrl。")
	}
	parsed, err := url.Parse(base)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return nil, fmt.Errorf("SearXNG baseUrl 无效：%s", base)
	}
	target := parsed.ResolveReference(&url.URL{Path: "/search"})
	q := target.Query()
	q.Set("q", query)
	q.Set("format", "json")
	q.Set("language", "zh-CN")
	target.RawQuery = q.Encode()

	client := &http.Client{Timeout: 20 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return fmt.Errorf("重定向次数过多")
		}
		return nil
	}}
	if !isLoopbackHostName(parsed.Hostname()) {
		if err := ai.ValidatePublicURL(parsed.String()); err != nil {
			return nil, err
		}
		client = ai.SafeHTTPClientForPublicURL(20 * time.Second)
	}
	req, err := http.NewRequest(http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 3<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("SearXNG 返回 HTTP %d；请确认已开启 format=json。", resp.StatusCode)
	}
	var payload struct {
		Results []struct {
			Title   string `json:"title"`
			URL     string `json:"url"`
			Content string `json:"content"`
			Engine  string `json:"engine"`
		} `json:"results"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return nil, err
	}
	out := []SearchResultItem{}
	for i, item := range payload.Results {
		if i >= clampSearchCount(count) || item.URL == "" {
			continue
		}
		title := item.Title
		if title == "" {
			title = "未命名结果"
		}
		source := item.Engine
		if source == "" {
			source = parsed.Hostname()
		}
		out = append(out, SearchResultItem{Title: title, URL: item.URL, Snippet: item.Content, Source: source, Rank: len(out) + 1})
	}
	return out, nil
}

var chromiumSearchURLs = map[string]func(string) string{
	"bing":         func(q string) string { return "https://cn.bing.com/search?q=" + url.QueryEscape(q) + "&setlang=zh-CN" },
	"baidu":        func(q string) string { return "https://www.baidu.com/s?wd=" + url.QueryEscape(q) },
	"sogou_wechat": func(q string) string { return "https://weixin.sogou.com/weixin?type=2&query=" + url.QueryEscape(q) },
	"duckduckgo":   func(q string) string { return "https://html.duckduckgo.com/html/?q=" + url.QueryEscape(q) },
}

var chromiumSearchSelectors = map[string]string{
	"bing":         "li.b_algo",
	"baidu":        ".result, .c-container",
	"sogou_wechat": ".news-list li",
	"duckduckgo":   ".result",
}

var chromiumEngineFallback = map[string][]string{
	"bing":         {"bing", "baidu", "sogou_wechat"},
	"baidu":        {"baidu", "bing", "sogou_wechat"},
	"sogou_wechat": {"sogou_wechat", "bing", "baidu"},
	"duckduckgo":   {"duckduckgo", "bing", "baidu"},
}

func (s *Server) researchDriver() *collectors.ChromeCdpDriver {
	profileKey := collectors.CollectionKey(s.Store.WorkspaceRoot, "research", "research")
	return collectors.NewChromeCdpDriver(collectors.ChromeCdpOptions{
		ProfileDir: filepath.Join(s.UserDataDir, "chrome-profiles", profileKey),
		Port:       collectors.ChromePortForKey(profileKey),
		Headless:   true,
	})
}

func closeResearchDriver(ctx context.Context, driver *collectors.ChromeCdpDriver) {
	_ = driver.CloseTarget(ctx)
	if driver.WasLaunchedByUs() {
		_ = driver.CloseBrowser(ctx)
	}
}

func searchOneEngine(ctx context.Context, driver *collectors.ChromeCdpDriver, engine, query string, count int) ([]SearchResultItem, error) {
	buildURL, ok := chromiumSearchURLs[engine]
	if !ok {
		return nil, fmt.Errorf("未知搜索引擎：%s", engine)
	}
	target := buildURL(query)
	if err := ai.ValidatePublicURL(target); err != nil {
		return nil, err
	}
	if err := driver.OpenTarget(ctx, target); err != nil {
		return nil, err
	}
	if err := collectors.CheckHumanGate(ctx, driver); err != nil {
		return nil, err
	}
	selector := chromiumSearchSelectors[engine]
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		value, err := driver.EvaluateValue(ctx, fmt.Sprintf("document.querySelectorAll(%s).length", strconvQuote(selector)))
		if err == nil {
			if n, ok := value.(float64); ok && n > 0 {
				break
			}
		}
		driver.Sleep(400)
	}
	script := fmt.Sprintf(`(() => {
		const container = %s;
		const engine = %s;
		const textOf = (el) => (el && (el.innerText || el.textContent)) ? (el.innerText || el.textContent).trim() : '';
		const pick = (root, selectors) => {
			for (const selector of selectors) {
				const el = root.querySelector(selector);
				if (el) { const text = textOf(el); if (text) return text; }
			}
			return '';
		};
		const anchorSelectors = engine === 'bing'
			? ['h2 a', 'a']
			: engine === 'baidu'
				? ['h3 a', 'a[href^="http"]']
				: engine === 'duckduckgo'
					? ['.result__a', 'a.result__a']
					: ['h3 a', 'a'];
		const snippetSelectors = engine === 'bing'
			? ['.b_caption p', '.b_snippet', 'p']
			: engine === 'baidu'
				? ['.c-abstract', '[class*="content-right"]', 'p']
				: engine === 'duckduckgo'
					? ['.result__snippet', '.result__body']
					: ['.txt-info', '.news-txt', 'p'];
		const results = [];
		for (const node of Array.from(document.querySelectorAll(container))) {
			const anchor = anchorSelectors.map((selector) => node.querySelector(selector)).find(Boolean);
			if (!anchor) continue;
			const title = textOf(anchor) || anchor.getAttribute('aria-label') || '';
			const href = anchor.href || '';
			if (!title || !href || !/^https?:/.test(href)) continue;
			if (engine === 'baidu' && /baidu\.com\/link\?url=/.test(href)) continue;
			results.push({ title, url: href, snippet: pick(node, snippetSelectors), source: engine });
			if (results.length >= 20) break;
		}
		return results;
	})()`, strconvQuote(selector), strconvQuote(engine))
	raw, err := driver.EvaluateValue(ctx, script)
	if err != nil {
		return nil, err
	}
	data, _ := json.Marshal(raw)
	var items []struct {
		Title   string `json:"title"`
		URL     string `json:"url"`
		Snippet string `json:"snippet"`
		Source  string `json:"source"`
	}
	if err := json.Unmarshal(data, &items); err != nil {
		return nil, err
	}
	out := []SearchResultItem{}
	for _, item := range items {
		if len(out) >= clampSearchCount(count) {
			break
		}
		out = append(out, SearchResultItem{Title: item.Title, URL: item.URL, Snippet: item.Snippet, Source: item.Source, Rank: len(out) + 1})
	}
	return out, nil
}

func strconvQuote(s string) string {
	data, _ := json.Marshal(s)
	return string(data)
}

func (s *Server) searchViaChromium(ctx context.Context, engine, query string, count int) ([]SearchResultItem, error) {
	order := chromiumEngineFallback[engine]
	if len(order) == 0 {
		order = []string{engine}
	}
	driver := s.researchDriver()
	defer closeResearchDriver(ctx, driver)
	errorsList := []string{}
	var gateErr error
	for _, candidate := range order {
		items, err := searchOneEngine(ctx, driver, candidate, query, count)
		if err == nil && len(items) > 0 {
			return items, nil
		}
		if err != nil {
			var hg *collectors.HumanGateError
			if errors.As(err, &hg) {
				// 无头临时资料目录无法人工过验证：先顺延下一个引擎，全部被拦才上报需人工处理。
				gateErr = err
				errorsList = append(errorsList, fmt.Sprintf("%s: %s", candidate, hg.Reason))
				continue
			}
			errorsList = append(errorsList, fmt.Sprintf("%s: %s", candidate, err.Error()))
			continue
		}
		errorsList = append(errorsList, fmt.Sprintf("%s: 返回 0 条", candidate))
	}
	if gateErr != nil {
		return nil, gateErr
	}
	return nil, fmt.Errorf("所有 Chromium 搜索页均未返回结果（%s）", strings.Join(errorsList, "；"))
}

func (s *Server) handleResearchSearch(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	query := strings.TrimSpace(strField(obj, "query"))
	if query == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "搜索关键词不能为空。")
		return
	}
	count := 10
	if v, ok := obj["count"].(float64); ok {
		count = int(v)
	}
	count = clampSearchCount(count)
	cfg := s.researchConfig()
	order := cfg.Order
	if backend := strField(obj, "backend"); backend != "" {
		if backend != "chromium" && backend != "searxng" && backend != "deepseek" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知搜索后端："+backend)
			return
		}
		order = []string{backend}
	}
	attempts := []SearchAttempt{}
	emptyBackend := ""
	var gateErr error
	for _, backend := range order {
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		var items []SearchResultItem
		var err error
		switch backend {
		case "searxng":
			if strings.TrimSpace(cfg.SearxngBaseURL) == "" {
				attempts = append(attempts, SearchAttempt{Backend: backend, OK: false, Count: 0, Message: "未配置 SearXNG"})
				cancel()
				continue
			}
			items, err = searchSearxng(cfg.SearxngBaseURL, query, count)
		case "chromium":
			items, err = s.searchViaChromium(ctx, cfg.ChromiumEngine, query, count)
		case "deepseek":
			if s.AI == nil {
				err = fmt.Errorf("AI 服务未初始化。")
			} else {
				var found []map[string]any
				found, err = s.AI.SearchHot(ctx, query, count)
				if err == nil {
					for i, item := range found {
						snippet := textOf(item["snippet"])
						if snippet == "" {
							snippet = textOf(item["summary"])
						}
						source := textOf(item["siteName"])
						if source == "" {
							source = "deepseek"
						}
						items = append(items, SearchResultItem{
							Title: textOf(item["title"]), URL: textOf(item["url"]),
							Snippet: snippet, Source: source, Rank: i + 1,
						})
					}
				}
			}
		}
		cancel()
		if err != nil {
			var hg *collectors.HumanGateError
			if errors.As(err, &hg) {
				// 先顺延后面的后端（SearXNG/DeepSeek），全部失败且含验证拦截时才报需人工处理。
				gateErr = err
				attempts = append(attempts, SearchAttempt{Backend: backend, OK: false, Count: 0, Message: hg.Reason})
				continue
			}
			attempts = append(attempts, SearchAttempt{Backend: backend, OK: false, Count: 0, Message: err.Error()})
			continue
		}
		attempts = append(attempts, SearchAttempt{Backend: backend, OK: true, Count: len(items), Message: fmt.Sprintf("%d 条结果", len(items))})
		if len(items) > 0 {
			writeOK(w, map[string]any{"query": query, "backend": backend, "items": items, "attempts": attempts})
			return
		}
		emptyBackend = backend
	}
	if emptyBackend != "" && gateErr == nil {
		writeOK(w, map[string]any{"query": query, "backend": emptyBackend, "items": []SearchResultItem{}, "attempts": attempts})
		return
	}
	parts := []string{}
	for _, attempt := range attempts {
		parts = append(parts, attempt.Backend+": "+attempt.Message)
	}
	if gateErr != nil {
		var hg *collectors.HumanGateError
		_ = errors.As(gateErr, &hg)
		s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", hg.Reason+"。请完成验证或配置 SearXNG/DeepSeek 后重试。尝试记录："+strings.Join(parts, "；"))
		return
	}
	s.writeErr(w, "ERR_PROVIDER_REQUEST", "所有搜索后端均未返回结果（"+strings.Join(parts, "；")+"）")
}

// ---------- fetch page (HTTP first, Chromium render fallback) ----------

type FetchedPage struct {
	ExtractedPage
	FetchedBy   string `json:"fetchedBy"`
	PreviewHash string `json:"previewHash,omitempty"`
}

const minReadableChars = 120

func (s *Server) fetchPageViaHTTP(ctx context.Context, target string) (*FetchedPage, string, error) {
	if err := ai.ValidatePublicURL(target); err != nil {
		return nil, "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("User-Agent", researchUserAgent)
	client := ai.SafeHTTPClientForPublicURL(25 * time.Second)
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 3<<20))
	if err != nil {
		return nil, "", err
	}
	finalURL := target
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL.String()
	}
	if resp.StatusCode == 401 || resp.StatusCode == 403 || resp.StatusCode == 503 {
		return nil, fmt.Sprintf("HTTP %d", resp.StatusCode), fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Sprintf("HTTP %d", resp.StatusCode), fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	extracted := extractReadableContent(string(data), finalURL)
	return &FetchedPage{ExtractedPage: extracted, FetchedBy: "http_fallback"}, "", nil
}

func (s *Server) fetchPageViaChromium(ctx context.Context, target string) (*FetchedPage, error) {
	driver := s.researchDriver()
	defer closeResearchDriver(ctx, driver)
	if err := driver.OpenTarget(ctx, target); err != nil {
		return nil, err
	}
	if err := collectors.CheckHumanGate(ctx, driver); err != nil {
		return nil, err
	}
	deadline := time.Now().Add(12 * time.Second)
	for time.Now().Before(deadline) {
		value, err := driver.EvaluateValue(ctx, `(() => { const ready = document.readyState === 'complete'; const text = document.body ? document.body.innerText.trim().length : 0; return ready && text > 120; })()`)
		if err == nil && value == true {
			break
		}
		driver.Sleep(500)
	}
	raw, err := driver.EvaluateValue(ctx, `(() => {
		const main = document.querySelector('article') || document.querySelector('main') || document.querySelector('#js_content') || document.querySelector('.rich_media_content') || document.body;
		const outer = document.documentElement ? document.documentElement.outerHTML : '';
		return main && main !== document.body ? main.outerHTML + outer : outer;
	})()`)
	if err != nil {
		return nil, err
	}
	htmlStr, _ := raw.(string)
	currentURL := target
	if v, err := driver.EvaluateValue(ctx, "location.href"); err == nil {
		if str, ok := v.(string); ok && str != "" {
			currentURL = str
		}
	}
	extracted := extractReadableContent(htmlStr, currentURL)
	if len([]rune(strings.TrimSpace(extracted.ContentMarkdown))) < minReadableChars {
		return nil, fmt.Errorf("Chromium 渲染后正文仍不足（可能需要登录或页面未加载）。")
	}
	return &FetchedPage{ExtractedPage: extracted, FetchedBy: "chromium"}, nil
}

func (s *Server) fetchPage(ctx context.Context, target string) (*FetchedPage, error) {
	// Apply the same public-address check before either transport.
	if err := ai.ValidatePublicURL(target); err != nil {
		return nil, err
	}
	httpPage, _, httpErr := s.fetchPageViaHTTP(ctx, target)
	if httpPage != nil && len([]rune(strings.TrimSpace(httpPage.ContentMarkdown))) >= minReadableChars {
		return httpPage, nil
	}
	rendered, renderErr := s.fetchPageViaChromium(ctx, target)
	if renderErr == nil {
		return rendered, nil
	}
	var gateErr *collectors.HumanGateError
	if errors.As(renderErr, &gateErr) {
		return nil, renderErr
	}
	if httpPage != nil {
		return httpPage, nil
	}
	httpMsg := ""
	if httpErr != nil {
		httpMsg = httpErr.Error()
	}
	return nil, fmt.Errorf("HTTP 与 Chromium 均未提取到正文：%s（HTTP 错误：%s）", renderErr.Error(), httpMsg)
}

func (s *Server) handleResearchFetch(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	target := strings.TrimSpace(strField(obj, "url"))
	if target == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 url。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	page, err := s.fetchPage(ctx, target)
	if err != nil {
		var gateErr *collectors.HumanGateError
		if errors.As(err, &gateErr) {
			s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", gateErr.Reason+"。请在专用 Chrome 窗口完成登录或验证后重试。")
			return
		}
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	if page == nil || len([]rune(strings.TrimSpace(page.ContentMarkdown))) < minReadableChars {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", fmt.Sprintf("正文不足 %d 字，未能取得完整内容，请检查来源或更换链接。", minReadableChars))
		return
	}
	page.PreviewHash = researchPreviewHash(page)
	writeOK(w, page)
}

// The preview and the save request are separated in time. Compare the
// server-fetched document, not a client-supplied copy of the article.
func researchPreviewHash(page *FetchedPage) string {
	data, _ := json.Marshal(page.ExtractedPage)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func platformOfResearchURL(raw string) string {
	host := ""
	if parsed, err := url.Parse(raw); err == nil {
		host = strings.ToLower(parsed.Hostname())
	}
	switch {
	case strings.Contains(host, "douyin"):
		return "douyin"
	case strings.Contains(host, "xiaohongshu") || strings.Contains(host, "xhslink"):
		return "xiaohongshu"
	case strings.Contains(host, "bilibili") || strings.Contains(host, "b23.tv"):
		return "bilibili"
	case strings.Contains(host, "youtube") || strings.Contains(host, "youtu.be"):
		return "youtube"
	case strings.Contains(host, "weixin") || strings.Contains(host, "wechat") || strings.Contains(host, "mp.weixin"):
		return "wechat"
	default:
		return "web"
	}
}

// Use the existing source/item unique index to resolve concurrent inserts.
// Unlike a collector refresh, "save to library" must never replace an
// earlier article, title, category or other user-maintained metadata.
func (s *Server) saveResearchArticle(page *FetchedPage, target, hint, expected string) (Reference, bool, error) {
	if page == nil || len([]rune(strings.TrimSpace(page.ContentMarkdown))) < minReadableChars {
		return Reference{}, false, fmt.Errorf("正文不足 %d 字，未保存。", minReadableChars)
	}
	if expected != "" && expected != researchPreviewHash(page) {
		return Reference{}, false, errors.New("网页内容已变化，未保存。请重新抓取并核对正文。")
	}
	title := page.Title
	if title == "" || title == "未命名页面" {
		title = defaultStr(strings.TrimSpace(hint), "未命名资料")
	}
	canonical := strings.TrimSpace(page.CanonicalURL)
	if u, err := url.Parse(canonical); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		canonical = target
	}
	now := store.NowISO()
	id := newUUID()
	result, err := s.Store.DB.Exec(`INSERT INTO references_items
		(id, source, source_item_id, url, title, author, published_at, observed_at, content_text,
		 created_at, updated_at, platform, category, status)
		VALUES (?, 'research', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '待分类', 'active')
		ON CONFLICT(source, source_item_id) WHERE source_item_id IS NOT NULL DO NOTHING`,
		id, canonical, canonical, title, page.Author, page.PublishedAt, now, page.ContentMarkdown,
		now, now, platformOfResearchURL(canonical))
	if err != nil {
		return Reference{}, false, err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return Reference{}, false, err
	}
	if n == 0 {
		err = s.Store.DB.QueryRow("SELECT id FROM references_items WHERE source = 'research' AND source_item_id = ?", canonical).Scan(&id)
		if err != nil {
			return Reference{}, false, err
		}
	}
	ref, err := s.getReference(id)
	if err != nil {
		return Reference{}, false, err
	}
	if ref.ContentText != page.ContentMarkdown {
		return Reference{}, false, errors.New("同一链接已有不同正文，未覆盖库内版本。请先查看已存资料。")
	}
	return ref, n == 0, nil
}

func (s *Server) handleResearchSaveToReferences(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	rawItems := anySlice(obj["items"])
	if len(rawItems) < 1 || len(rawItems) > 5 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请勾选 1-5 条要抓取全文的资料。")
		return
	}
	saved := []map[string]any{}
	failed := []map[string]any{}
	for _, raw := range rawItems {
		record, _ := raw.(map[string]any)
		target := strings.TrimSpace(textOf(record["url"]))
		if target == "" {
			failed = append(failed, map[string]any{"url": "", "message": "缺少 url"})
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		page, err := s.fetchPage(ctx, target)
		cancel()
		if err != nil {
			failed = append(failed, map[string]any{"url": target, "message": err.Error()})
			continue
		}
		ref, existing, err := s.saveResearchArticle(page, target, textOf(record["title"]), textOf(record["previewHash"]))
		if err != nil {
			failed = append(failed, map[string]any{"url": target, "message": err.Error()})
			continue
		}
		saved = append(saved, map[string]any{
			"referenceId": ref.ID, "title": ref.Title, "existing": existing,
			"url": target, "fetchedBy": page.FetchedBy,
		})
	}
	// 稳定排序让前端断言可预期（按标题）
	sort.SliceStable(saved, func(i, j int) bool {
		return fmt.Sprint(saved[i]["title"]) < fmt.Sprint(saved[j]["title"])
	})
	writeOK(w, map[string]any{"saved": saved, "failed": failed})
}
