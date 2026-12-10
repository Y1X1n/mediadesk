package api

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

var wechatAPIBase = "https://api.weixin.qq.com"

type wechatTheme struct {
	ID              string `json:"id"`
	Label           string `json:"label"`
	Accent          string `json:"accent"`
	Text            string `json:"text"`
	Muted           string `json:"muted"`
	Background      string `json:"background"`
	QuoteBackground string `json:"quoteBackground"`
	CodeBackground  string `json:"codeBackground"`
	FontFamily      string `json:"fontFamily"`
	TitleSize       string `json:"titleSize"`
	BodySize        string `json:"bodySize"`
	LineHeight      string `json:"lineHeight"`
	ParagraphGap    string `json:"paragraphGap"`
}

var wechatThemes = []wechatTheme{
	{ID: "ink", Label: "墨蓝商务", Accent: "#1e3a5f", Text: "#1f2933", Muted: "#6b7280", Background: "#ffffff", QuoteBackground: "#f2f5f9", CodeBackground: "#f6f8fa", FontFamily: `"PingFang SC","Microsoft YaHei",system-ui,sans-serif`, TitleSize: "22px", BodySize: "16px", LineHeight: "1.85", ParagraphGap: "1.1em"},
	{ID: "magazine", Label: "极简杂志", Accent: "#111111", Text: "#222222", Muted: "#8a8a8a", Background: "#ffffff", QuoteBackground: "#f7f6f3", CodeBackground: "#f7f6f3", FontFamily: `Georgia,"Songti SC","SimSun",serif`, TitleSize: "24px", BodySize: "16px", LineHeight: "1.9", ParagraphGap: "1.2em"},
	{ID: "warm_gray", Label: "暖灰叙事", Accent: "#8a5a44", Text: "#3b3632", Muted: "#8f847c", Background: "#fdfcfb", QuoteBackground: "#f4efea", CodeBackground: "#f4efea", FontFamily: `"PingFang SC","Microsoft YaHei",system-ui,sans-serif`, TitleSize: "22px", BodySize: "16px", LineHeight: "1.9", ParagraphGap: "1.15em"},
	{ID: "tech_notes", Label: "技术笔记", Accent: "#0f766e", Text: "#1f2933", Muted: "#64748b", Background: "#ffffff", QuoteBackground: "#f0fdfa", CodeBackground: "#f1f5f9", FontFamily: `"JetBrains Mono","Cascadia Code","Microsoft YaHei",monospace`, TitleSize: "21px", BodySize: "15px", LineHeight: "1.85", ParagraphGap: "1em"},
	{ID: "classic", Label: "经典阅读", Accent: "#7c2d12", Text: "#292524", Muted: "#78716c", Background: "#fffefb", QuoteBackground: "#faf5ef", CodeBackground: "#f5f5f4", FontFamily: `"Songti SC","SimSun",Georgia,serif`, TitleSize: "23px", BodySize: "17px", LineHeight: "2", ParagraphGap: "1.2em"},
}

func wechatThemeByID(id string) wechatTheme {
	for _, t := range wechatThemes {
		if t.ID == id {
			return t
		}
	}
	return wechatThemes[0]
}

func escapeHTMLText(s string) string {
	replacer := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&#39;")
	return replacer.Replace(s)
}

var dangerousTags = []string{"script", "style", "iframe", "object", "embed", "svg", "math", "template", "form", "input", "button", "textarea", "select", "link", "meta", "base", "video", "audio", "source"}

func sanitizeHTML(html string) string {
	out := html
	out = regexp.MustCompile(`(?s)<!--.*?-->`).ReplaceAllString(out, "")
	for _, tag := range dangerousTags {
		out = regexp.MustCompile(`(?is)<`+tag+`\b[^>]*>.*?</`+tag+`>`).ReplaceAllString(out, "")
		out = regexp.MustCompile(`(?i)<`+tag+`\b[^>]*/?>`).ReplaceAllString(out, "")
	}
	out = regexp.MustCompile(`(?i)\son[a-z]+\s*=\s*"[^"]*"`).ReplaceAllString(out, "")
	out = regexp.MustCompile(`(?i)\son[a-z]+\s*=\s*'[^']*'`).
		ReplaceAllString(out, "")
	out = regexp.MustCompile(`(?i)\son[a-z]+\s*=\s*[^\s>]+`).ReplaceAllString(out, "")
	out = regexp.MustCompile(`(?i)\ssrcdoc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)`).ReplaceAllString(out, "")
	out = regexp.MustCompile(`(?i)\s(?:href|src|xlink:href)\s*=\s*"\s*(?:javascript|vbscript|data:text/html)[^"]*"`).
		ReplaceAllString(out, ` href="#"`)
	out = regexp.MustCompile(`(?i)\s(?:href|src|xlink:href)\s*=\s*'\s*(?:javascript|vbscript|data:text/html)[^']*'`).
		ReplaceAllString(out, " href='#'")
	out = regexp.MustCompile(`(?i)style\s*=\s*"([^"]*)"`).ReplaceAllStringFunc(out, func(m string) string {
		sub := regexp.MustCompile(`(?i)style\s*=\s*"([^"]*)"`).FindStringSubmatch(m)
		if len(sub) > 1 && regexp.MustCompile(`(?i)expression\s*\(|url\s*\(\s*['"]?\s*javascript:`).MatchString(sub[1]) {
			return `style=""`
		}
		return m
	})
	return out
}

func stripMarkdownText(text string) string {
	text = regexp.MustCompile("(?s)```.*?```").ReplaceAllString(text, " ")
	text = regexp.MustCompile(`!\[[^\]]*\]\([^)]*\)`).ReplaceAllString(text, " ")
	text = regexp.MustCompile(`\[([^\]]+)\]\([^)]*\)`).ReplaceAllString(text, "$1")
	text = regexp.MustCompile(`[#>*_`+"`"+`~-]+`).ReplaceAllString(text, " ")
	text = regexp.MustCompile(`\s+`).ReplaceAllString(text, " ")
	return strings.TrimSpace(text)
}

func inlineMarkdown(text string, theme wechatTheme) string {
	escaped := escapeHTMLText(text)
	// images first
	escaped = regexp.MustCompile(`!\[([^\]]*)\]\(([^)]+)\)`).ReplaceAllStringFunc(escaped, func(m string) string {
		sub := regexp.MustCompile(`!\[([^\]]*)\]\(([^)]+)\)`).FindStringSubmatch(m)
		return fmt.Sprintf(`<img src="%s" alt="%s" style="max-width:100%%;border-radius:8px;margin:16px 0;" />`, sub[2], sub[1])
	})
	escaped = regexp.MustCompile(`\[([^\]]+)\]\(([^)]+)\)`).ReplaceAllStringFunc(escaped, func(m string) string {
		sub := regexp.MustCompile(`\[([^\]]+)\]\(([^)]+)\)`).FindStringSubmatch(m)
		return fmt.Sprintf(`<a href="%s" style="color:%s;text-decoration:none;">%s</a>`, sub[2], theme.Accent, sub[1])
	})
	escaped = regexp.MustCompile(`\*\*([^*]+)\*\*`).ReplaceAllString(escaped, "<strong>$1</strong>")
	escaped = regexp.MustCompile(`\*([^*]+)\*`).ReplaceAllString(escaped, "<em>$1</em>")
	escaped = regexp.MustCompile("`([^`]+)`").ReplaceAllString(escaped, `<code style="background:`+theme.CodeBackground+`;padding:2px 6px;border-radius:4px;">$1</code>`)
	return escaped
}

func renderWechatBody(markdown string, theme wechatTheme) string {
	lines := strings.Split(markdown, "\n")
	var out strings.Builder
	inCode := false
	var codeLines []string
	flushCode := func() {
		if codeLines != nil {
			out.WriteString(fmt.Sprintf(`<pre style="background:%s;border-radius:8px;padding:16px;overflow-x:auto;font-size:13px;line-height:1.6;">%s</pre>`, theme.CodeBackground, escapeHTMLText(strings.Join(codeLines, "\n"))))
			codeLines = nil
		}
	}
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "```") {
			if inCode {
				inCode = false
				flushCode()
			} else {
				inCode = true
				codeLines = []string{}
			}
			continue
		}
		if inCode {
			codeLines = append(codeLines, line)
			continue
		}
		if trimmed == "" {
			continue
		}
		switch {
		case strings.HasPrefix(trimmed, "# "):
			out.WriteString(fmt.Sprintf(`<h1 style="font-size:%s;color:%s;margin:24px 0 10px;line-height:1.4;">%s</h1><div style="width:46px;height:3px;border-radius:2px;background:%s;margin:0 0 14px;"></div>`, theme.TitleSize, theme.Text, inlineMarkdown(trimmed[2:], theme), theme.Accent))
		case strings.HasPrefix(trimmed, "## "):
			out.WriteString(fmt.Sprintf(`<h2 style="font-size:19px;color:%s;margin:22px 0 10px;line-height:1.5;">%s</h2>`, theme.Accent, inlineMarkdown(trimmed[3:], theme)))
		case strings.HasPrefix(trimmed, "### "):
			out.WriteString(fmt.Sprintf(`<h3 style="font-size:17px;color:%s;margin:18px 0 8px;">%s</h3>`, theme.Text, inlineMarkdown(trimmed[4:], theme)))
		case strings.HasPrefix(trimmed, ">"):
			out.WriteString(fmt.Sprintf(`<blockquote style="background:%s;border-left:4px solid %s;margin:16px 0;padding:12px 16px;color:%s;border-radius:0 8px 8px 0;">%s</blockquote>`, theme.QuoteBackground, theme.Accent, theme.Muted, inlineMarkdown(strings.TrimSpace(strings.TrimPrefix(trimmed, ">")), theme)))
		case trimmed == "---" || trimmed == "***":
			out.WriteString(`<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;" />`)
		case strings.HasPrefix(trimmed, "- ") || strings.HasPrefix(trimmed, "* "):
			out.WriteString(fmt.Sprintf(`<p style="margin:6px 0;padding-left:18px;">• %s</p>`, inlineMarkdown(strings.TrimSpace(trimmed[2:]), theme)))
		default:
			out.WriteString(fmt.Sprintf(`<p style="margin:0 0 %s;line-height:%s;color:%s;">%s</p>`, theme.ParagraphGap, theme.LineHeight, theme.Text, inlineMarkdown(trimmed, theme)))
		}
	}
	flushCode()
	return out.String()
}

func (s *Server) wechatCredentials() (appID, appSecret string, ok bool) {
	raw := s.Secrets.KeyOf("wechat-app")
	if strings.TrimSpace(raw) == "" {
		return "", "", false
	}
	var parsed struct {
		AppID     string `json:"appId"`
		AppSecret string `json:"appSecret"`
	}
	if json.Unmarshal([]byte(raw), &parsed) != nil {
		return "", "", false
	}
	return parsed.AppID, parsed.AppSecret, parsed.AppID != ""
}

func maskAppID(appID string) string {
	if len(appID) <= 6 {
		return "****"
	}
	return appID[:6] + "****" + appID[len(appID)-4:]
}

func (s *Server) handleWechatInfo(w http.ResponseWriter) {
	appID, secret, ok := s.wechatCredentials()
	masked := ""
	if ok {
		masked = maskAppID(appID)
	}
	writeOK(w, map[string]any{
		"appIdMasked": masked, "appIdConfigured": ok && strings.TrimSpace(appID) != "",
		"secretConfigured": ok && strings.TrimSpace(secret) != "",
	})
}

func (s *Server) handleSaveWechatConfig(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	appID := strings.TrimSpace(strField(obj, "appId"))
	appSecret := strField(obj, "appSecret")
	value, _ := json.Marshal(map[string]string{"appId": appID, "appSecret": appSecret})
	if err := s.Secrets.Set("wechat-app", map[string]any{"type": "api_key", "key": string(value)}); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	s.handleWechatInfo(w)
}

func (s *Server) renderWechatArticle(input map[string]any) (map[string]any, projectRow, error) {
	projectID := strField(input, "projectId")
	project, err := s.getProject(projectID)
	if err != nil {
		return nil, project, fmt.Errorf("项目不存在")
	}
	markdown := strField(input, "markdown")
	if markdown == "" {
		content, _, err := s.readScriptContent(project.FolderRelPath)
		if err != nil {
			return nil, project, err
		}
		markdown = content
	}
	theme := wechatThemeByID(strFieldDef(input, "themeId", "ink"))
	title := strField(input, "title")
	if title == "" {
		for _, line := range strings.Split(markdown, "\n") {
			trimmed := strings.TrimSpace(line)
			if strings.HasPrefix(trimmed, "# ") {
				title = strings.TrimSpace(trimmed[2:])
				break
			}
		}
	}
	if title == "" {
		title = project.Title
	}
	digest := strField(input, "digest")
	plain := stripMarkdownText(markdown)
	if digest == "" {
		runes := []rune(plain)
		if len(runes) > 100 {
			digest = string(runes[:100])
		} else {
			digest = plain
		}
	}
	body := renderWechatBody(markdown, theme)
	html := fmt.Sprintf(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>%s</title></head><body style="margin:0;background:%s;font-family:%s;color:%s;"><section style="max-width:677px;margin:0 auto;padding:24px 20px 40px;font-size:%s;">%s</section></body></html>`,
		escapeHTMLText(title), theme.Background, theme.FontFamily, theme.Text, theme.BodySize, body)
	return map[string]any{
		"title": title, "digest": digest, "html": sanitizeHTML(html),
		"htmlBody": sanitizeHTML(body), "themeId": theme.ID, "plainText": plain,
	}, project, nil
}

func (s *Server) handlePublishThemes(w http.ResponseWriter) {
	writeOK(w, wechatThemes)
}

func (s *Server) handleWechatRender(w http.ResponseWriter, args []json.RawMessage) {
	result, _, err := s.renderWechatArticle(argObject(args, 0))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	writeOK(w, result)
}

func timestampName() string {
	now := time.Now()
	return fmt.Sprintf("%04d%02d%02d_%02d%02d%02d", now.Year(), int(now.Month()), now.Day(), now.Hour(), now.Minute(), now.Second())
}

func (s *Server) handleWechatExportHtml(w http.ResponseWriter, args []json.RawMessage) {
	input := argObject(args, 0)
	result, project, err := s.renderWechatArticle(input)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	exportRel := "exports/wechat_" + timestampName()
	exportDir := filepath.Join(dir, filepath.FromSlash(exportRel))
	if err := os.MkdirAll(exportDir, 0o755); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	htmlText, _ := result["html"].(string)
	// bundle local markdown images into the zip with rewritten references
	markdown := strField(input, "markdown")
	if markdown == "" {
		markdown, _, _ = s.readScriptContent(project.FolderRelPath)
	}
	images := map[string][]byte{}
	for _, m := range regexp.MustCompile(`!\[[^\]]*\]\(([^)]+)\)`).FindAllStringSubmatch(markdown, -1) {
		if len(m) < 2 {
			continue
		}
		src := m[1]
		if strings.HasPrefix(src, "http") || strings.HasPrefix(src, "data:") {
			continue
		}
		candidate := src
		if !filepath.IsAbs(candidate) {
			candidate = filepath.Join(dir, filepath.FromSlash(src))
		}
		if data, err := os.ReadFile(candidate); err == nil {
			base := filepath.Base(candidate)
			images[base] = data
			htmlText = strings.ReplaceAll(htmlText, escapeHTMLText(src), "images/"+base)
		}
	}
	htmlRelPath := exportRel + "/index.html"
	if err := os.WriteFile(filepath.Join(exportDir, "index.html"), []byte(htmlText), 0o644); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	zipRelPath := exportRel + ".zip"
	zipPath := filepath.Join(dir, filepath.FromSlash(zipRelPath))
	zipFile, err := os.Create(zipPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	zw := zip.NewWriter(zipFile)
	hw, _ := zw.Create("index.html")
	_, _ = hw.Write([]byte(htmlText))
	for name, data := range images {
		fw, _ := zw.Create("images/" + name)
		_, _ = fw.Write(data)
	}
	_ = zw.Close()
	_ = zipFile.Close()
	writeOK(w, map[string]any{
		"htmlRelPath": htmlRelPath, "zipRelPath": zipRelPath, "title": result["title"],
	})
}

func (s *Server) wechatAccessToken(appID, appSecret string, cache *wechatTokenCache) (string, error) {
	if cache != nil {
		if token, ok := cache.get(); ok {
			return token, nil
		}
	}
	url := fmt.Sprintf("%s/cgi-bin/token?grant_type=client_credential&appid=%s&secret=%s", wechatAPIBase, appID, appSecret)
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var parsed struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
		ErrCode     int    `json:"errcode"`
		ErrMsg      string `json:"errmsg"`
	}
	data, _ := io.ReadAll(resp.Body)
	if json.Unmarshal(data, &parsed) != nil || parsed.AccessToken == "" {
		return "", fmt.Errorf("获取微信 access_token 失败: %s", string(data))
	}
	if cache != nil {
		cache.set(parsed.AccessToken, time.Duration(parsed.ExpiresIn)*time.Second)
	}
	return parsed.AccessToken, nil
}

type wechatTokenCache struct {
	token     string
	expiresAt time.Time
}

func (c *wechatTokenCache) get() (string, bool) {
	if c.token != "" && time.Now().Before(c.expiresAt) {
		return c.token, true
	}
	return "", false
}
func (c *wechatTokenCache) set(token string, ttl time.Duration) {
	c.token = token
	c.expiresAt = time.Now().Add(ttl - 5*time.Minute)
}

var globalWechatTokenCache = &wechatTokenCache{}

func (s *Server) handleWechatPushDraft(w http.ResponseWriter, args []json.RawMessage) {
	input := argObject(args, 0)
	result, project, err := s.renderWechatArticle(input)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	appID, appSecret, ok := s.wechatCredentials()
	if !ok {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "尚未配置公众号 AppID/AppSecret，请先在设置页保存公众号配置。")
		return
	}
	token, err := s.wechatAccessToken(appID, appSecret, globalWechatTokenCache)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	client := &http.Client{Timeout: 30 * time.Second}
	uploadImage := func(path string) (string, error) {
		data, err := os.ReadFile(path)
		if err != nil {
			return "", err
		}
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		part, _ := mw.CreateFormFile("media", filepath.Base(path))
		_, _ = part.Write(data)
		_ = mw.Close()
		req, _ := http.NewRequest(http.MethodPost, fmt.Sprintf("%s/cgi-bin/media/uploadimg?access_token=%s", wechatAPIBase, token), &buf)
		req.Header.Set("content-type", mw.FormDataContentType())
		resp, err := client.Do(req)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		var parsed struct {
			URL string `json:"url"`
		}
		respBody, _ := io.ReadAll(resp.Body)
		if json.Unmarshal(respBody, &parsed) != nil || parsed.URL == "" {
			return "", fmt.Errorf("公众号图片上传失败: %s", string(respBody))
		}
		return parsed.URL, nil
	}
	// cover: first image asset in project, else first markdown image file
	dir, _ := s.projectDir(project.FolderRelPath)
	coverPath := ""
	if rows, err := s.Store.DB.Query(
		`SELECT rel_path FROM media_assets WHERE project_id = ? AND kind IN ('image','cover') ORDER BY created_at LIMIT 1`, project.ID); err == nil {
		if rows.Next() {
			var rel string
			if rows.Scan(&rel) == nil {
				coverPath = filepath.Join(dir, filepath.FromSlash(rel))
			}
		}
		rows.Close()
	}
	htmlText, _ := result["html"].(string)
	markdown := strField(input, "markdown")
	if markdown == "" {
		markdown, _, _ = s.readScriptContent(project.FolderRelPath)
	}
	for _, m := range regexp.MustCompile(`!\[[^\]]*\]\(([^)]+)\)`).FindAllStringSubmatch(markdown, -1) {
		if len(m) < 2 {
			continue
		}
		src := m[1]
		if strings.HasPrefix(src, "http") || strings.HasPrefix(src, "data:") {
			continue
		}
		candidate := src
		if !filepath.IsAbs(candidate) {
			candidate = filepath.Join(dir, filepath.FromSlash(src))
		}
		remote, err := uploadImage(candidate)
		if err == nil {
			htmlText = strings.ReplaceAll(htmlText, escapeHTMLText(src), remote)
			if coverPath == "" {
				coverPath = candidate
			}
		}
	}
	if coverPath == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "公众号草稿需要一张封面图，请先在素材中添加图片或在正文中引用本地图片。")
		return
	}
	thumbMediaID, err := func() (string, error) {
		data, err := os.ReadFile(coverPath)
		if err != nil {
			return "", err
		}
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		part, _ := mw.CreateFormFile("media", filepath.Base(coverPath))
		_, _ = part.Write(data)
		_ = mw.Close()
		req, _ := http.NewRequest(http.MethodPost, fmt.Sprintf("%s/cgi-bin/material/add_material?access_token=%s&type=image", wechatAPIBase, token), &buf)
		req.Header.Set("content-type", mw.FormDataContentType())
		resp, err := client.Do(req)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		var parsed struct {
			MediaID string `json:"media_id"`
		}
		respBody, _ := io.ReadAll(resp.Body)
		if json.Unmarshal(respBody, &parsed) != nil || parsed.MediaID == "" {
			return "", fmt.Errorf("公众号封面上传失败: %s", string(respBody))
		}
		return parsed.MediaID, nil
	}()
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	title, _ := result["title"].(string)
	digest, _ := result["digest"].(string)
	draftBody, _ := json.Marshal(map[string]any{
		"articles": []map[string]any{{
			"title": title, "digest": digest, "content": htmlText, "thumb_media_id": thumbMediaID,
		}},
	})
	req, _ := http.NewRequest(http.MethodPost, fmt.Sprintf("%s/cgi-bin/draft/add?access_token=%s", wechatAPIBase, token), bytes.NewReader(draftBody))
	req.Header.Set("content-type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	defer resp.Body.Close()
	var parsed struct {
		MediaID string `json:"media_id"`
	}
	respBody, _ := io.ReadAll(resp.Body)
	if json.Unmarshal(respBody, &parsed) != nil || parsed.MediaID == "" {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", fmt.Sprintf("公众号草稿创建失败: %s", string(respBody)))
		return
	}
	writeOK(w, map[string]any{"mediaId": parsed.MediaID})
}

type platformDef struct {
	ID, Label, Style string
	TitleLimit       int
	SummaryLimit     int
}

var publishPlatforms = []platformDef{
	{"douyin", "抖音", "口语、强钩子、前三秒抓人，话题标签用 # 开头", 30, 500},
	{"channels", "微信视频号", "克制可信、强调价值与身份感，适合熟人社交传播", 30, 1000},
	{"xiaohongshu", "小红书", "真实体验感、分点清晰、适度情绪价值，少用硬广口气", 20, 1000},
	{"bilibili", "B 站", "信息密度高、有观点、可玩梗但不过度，尊重社区语感", 40, 2000},
	{"youtube", "YouTube", "清晰直接、SEO 友好，首句说明视频能解决什么问题", 80, 5000},
	{"custom", "自定义平台", "中性专业，保留原文核心信息", 60, 2000},
}

func (s *Server) handlePublishPlatforms(w http.ResponseWriter) {
	out := []map[string]any{}
	for _, p := range publishPlatforms {
		out = append(out, map[string]any{
			"id": p.ID, "label": p.Label, "titleLimit": p.TitleLimit,
			"summaryLimit": p.SummaryLimit, "style": p.Style,
		})
	}
	writeOK(w, out)
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) > max {
		return string(r[:max])
	}
	return s
}

func (s *Server) handlePublishExportPlatform(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	platformID := strField(obj, "platform")
	var platform *platformDef
	for i := range publishPlatforms {
		if publishPlatforms[i].ID == platformID {
			platform = &publishPlatforms[i]
		}
	}
	if platform == nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知目标平台："+platformID)
		return
	}
	project, err := s.getProject(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	content, _, _ := s.readScriptContent(project.FolderRelPath)
	plain := stripMarkdownText(content)
	summary := truncateRunes(plain, platform.SummaryLimit)
	adaptation := map[string]any{
		"title":   truncateRunes(project.Title, platform.TitleLimit),
		"summary": summary, "tags": project.Tags,
		"coverSuggestion": "", "notes": platform.Style,
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	exportRel := fmt.Sprintf("exports/%s_%s", platform.ID, timestampName())
	exportDir := filepath.Join(dir, filepath.FromSlash(exportRel))
	if err := os.MkdirAll(exportDir, 0o755); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	files := map[string][]byte{
		"title.txt":   []byte(fmt.Sprintf("%v\n", adaptation["title"])),
		"summary.txt": []byte(summary + "\n"),
	}
	adaptJSON, _ := json.MarshalIndent(adaptation, "", "  ")
	files["adaptation.json"] = append(adaptJSON, '\n')
	// cover: first image asset copied when present
	var coverRel string
	_ = s.Store.DB.QueryRow(
		`SELECT rel_path FROM media_assets WHERE project_id = ? AND kind IN ('image','cover') ORDER BY created_at LIMIT 1`,
		projectID).Scan(&coverRel)
	if coverRel != "" {
		if data, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(coverRel))); err == nil {
			files["cover"+filepath.Ext(coverRel)] = data
		}
	}
	manifestFiles := []map[string]any{}
	for name, data := range files {
		if err := os.WriteFile(filepath.Join(exportDir, name), data, 0o644); err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		sum := sha256.Sum256(data)
		manifestFiles = append(manifestFiles, map[string]any{
			"name": name, "bytes": len(data), "sha256": hex.EncodeToString(sum[:]),
		})
	}
	// deterministic order for checksum
	for i := 0; i < len(manifestFiles); i++ {
		for j := i + 1; j < len(manifestFiles); j++ {
			if manifestFiles[j]["name"].(string) < manifestFiles[i]["name"].(string) {
				manifestFiles[i], manifestFiles[j] = manifestFiles[j], manifestFiles[i]
			}
		}
	}
	checksumData := ""
	for _, f := range manifestFiles {
		checksumData += fmt.Sprintf("%s:%s\n", f["name"], f["sha256"])
	}
	checksumSum := sha256.Sum256([]byte(checksumData))
	manifest := map[string]any{
		"platform": platform.ID, "label": platform.Label,
		"generatedAt": store.NowISO(), "files": manifestFiles,
		"checksum": hex.EncodeToString(checksumSum[:]),
	}
	manifestJSON, _ := json.MarshalIndent(manifest, "", "  ")
	_ = os.WriteFile(filepath.Join(exportDir, "manifest.json"), append(manifestJSON, '\n'), 0o644)
	zipRelPath := exportRel + ".zip"
	zipFile, err := os.Create(filepath.Join(dir, filepath.FromSlash(zipRelPath)))
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	zw := zip.NewWriter(zipFile)
	for name, data := range files {
		fw, _ := zw.Create(name)
		_, _ = fw.Write(data)
	}
	mfw, _ := zw.Create("manifest.json")
	_, _ = mfw.Write(append(manifestJSON, '\n'))
	_ = zw.Close()
	_ = zipFile.Close()

	recordID := newUUID()
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`INSERT INTO publish_records (id, project_id, platform, status, export_rel_path, external_id, published_url, published_at, metrics_json, review_notes, created_at, updated_at)
		 VALUES (?, ?, ?, 'exported', ?, NULL, NULL, NULL, '{}', '', ?, ?)`,
		recordID, projectID, platform.ID, exportRel, now, now); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{
		"recordId": recordID, "exportRelPath": exportRel, "zipRelPath": zipRelPath,
		"adaptation": adaptation, "manifest": manifest,
	})
}

func (s *Server) handlePublishPrepareVideo(w http.ResponseWriter, args []json.RawMessage) {
	projectID := ""
	if obj := argObject(args, 0); obj != nil {
		projectID = strField(obj, "projectId")
	}
	if projectID == "" {
		projectID = argString(args, 0)
	}
	if _, err := s.getProject(projectID); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	rows, err := s.Store.DB.Query(
		`SELECT id, filename, duration_ms FROM media_assets WHERE project_id = ? AND kind = 'video' ORDER BY created_at`, projectID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	videos := []map[string]any{}
	for rows.Next() {
		var id, filename string
		var duration sql.NullInt64
		if rows.Scan(&id, &filename, &duration) == nil {
			videos = append(videos, map[string]any{
				"assetId": id, "filename": filename, "durationMs": duration,
			})
		}
	}
	writeOK(w, map[string]any{
		"projectId": projectID, "ready": len(videos) > 0,
		"videos": videos, "videoAssets": videos, "assets": videos,
	})
}

// ---------- publish records ----------

type PublishRecord struct {
	ID            string          `json:"id"`
	ProjectID     string          `json:"projectId"`
	ProjectTitle  string          `json:"projectTitle"`
	Platform      string          `json:"platform"`
	Status        string          `json:"status"`
	ExportRelPath *string         `json:"exportRelPath"`
	ExternalID    *string         `json:"externalId"`
	PublishedURL  *string         `json:"publishedUrl"`
	PublishedAt   *string         `json:"publishedAt"`
	Metrics       json.RawMessage `json:"metrics"`
	ReviewNotes   string          `json:"reviewNotes"`
	CreatedAt     string          `json:"createdAt"`
	UpdatedAt     string          `json:"updatedAt"`
}

func scanPublishRecord(row interface{ Scan(dest ...any) error }) (PublishRecord, error) {
	var r PublishRecord
	var exportRel, externalID, publishedURL, publishedAt sql.NullString
	var metricsRaw string
	err := row.Scan(&r.ID, &r.ProjectID, &r.ProjectTitle, &r.Platform, &r.Status, &exportRel,
		&externalID, &publishedURL, &publishedAt, &metricsRaw, &r.ReviewNotes, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		return r, err
	}
	r.ExportRelPath = scanNullableString(exportRel)
	r.ExternalID = scanNullableString(externalID)
	r.PublishedURL = scanNullableString(publishedURL)
	r.PublishedAt = scanNullableString(publishedAt)
	if strings.TrimSpace(metricsRaw) == "" {
		metricsRaw = "{}"
	}
	r.Metrics = json.RawMessage(metricsRaw)
	return r, nil
}

const publishRecordSelect = `pr.id, pr.project_id, p.title, pr.platform, pr.status, pr.export_rel_path,
	pr.external_id, pr.published_url, pr.published_at, pr.metrics_json, pr.review_notes, pr.created_at, pr.updated_at`

func (s *Server) getPublishRecord(id string) (PublishRecord, error) {
	return scanPublishRecord(s.Store.DB.QueryRow(
		`SELECT `+publishRecordSelect+` FROM publish_records pr LEFT JOIN projects p ON p.id = pr.project_id WHERE pr.id = ?`, id))
}

func (s *Server) handlePublishRecords(w http.ResponseWriter, args []json.RawMessage) {
	projectID := strField(argObject(args, 0), "projectId")
	var rows *sql.Rows
	var err error
	if projectID != "" {
		rows, err = s.Store.DB.Query(
			`SELECT `+publishRecordSelect+` FROM publish_records pr LEFT JOIN projects p ON p.id = pr.project_id WHERE pr.project_id = ? ORDER BY pr.updated_at DESC`, projectID)
	} else {
		rows, err = s.Store.DB.Query(
			`SELECT ` + publishRecordSelect + ` FROM publish_records pr LEFT JOIN projects p ON p.id = pr.project_id ORDER BY pr.updated_at DESC`)
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []PublishRecord{}
	for rows.Next() {
		r, err := scanPublishRecord(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, r)
	}
	writeOK(w, out)
}

func (s *Server) handlePublishCreateRecord(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	if _, err := s.getProject(projectID); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	status := strFieldDef(obj, "status", "exported")
	metrics := "{}"
	if raw, ok := obj["metrics"]; ok {
		data, _ := json.Marshal(raw)
		metrics = string(data)
	}
	now := store.NowISO()
	id := newUUID()
	if _, err := s.Store.DB.Exec(
		`INSERT INTO publish_records (id, project_id, platform, status, export_rel_path, external_id, published_url, published_at, metrics_json, review_notes, created_at, updated_at)
		 VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
		id, projectID, strField(obj, "platform"), status,
		optStringPtr(obj, "publishedUrl"), optStringPtr(obj, "publishedAt"), metrics,
		strField(obj, "reviewNotes"), now, now); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	record, _ := s.getPublishRecord(id)
	writeOK(w, record)
}

func (s *Server) handlePublishUpdateRecord(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	current, err := s.getPublishRecord(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "发布记录不存在。")
		return
	}
	status := current.Status
	if v, ok := obj["status"].(string); ok {
		status = v
	}
	publishedURL := current.PublishedURL
	if v, ok := obj["publishedUrl"]; ok {
		if s2, ok := v.(string); ok {
			publishedURL = &s2
		} else if v == nil {
			publishedURL = nil
		}
	}
	publishedAt := current.PublishedAt
	if v, ok := obj["publishedAt"]; ok {
		if s2, ok := v.(string); ok {
			publishedAt = &s2
		} else if v == nil {
			publishedAt = nil
		}
	}
	metrics := string(current.Metrics)
	if raw, ok := obj["metrics"]; ok {
		data, _ := json.Marshal(raw)
		metrics = string(data)
	}
	notes := current.ReviewNotes
	if v, ok := obj["reviewNotes"].(string); ok {
		notes = v
	}
	if _, err := s.Store.DB.Exec(
		`UPDATE publish_records SET status = ?, published_url = ?, published_at = ?, metrics_json = ?, review_notes = ?, updated_at = ? WHERE id = ?`,
		status, publishedURL, publishedAt, metrics, notes, store.NowISO(), id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	record, _ := s.getPublishRecord(id)
	writeOK(w, record)
}

func (s *Server) handlePublishConfirm(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	current, err := s.getPublishRecord(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "发布记录不存在。")
		return
	}
	// confirm = mark published with the supplied url/metrics/notes when present
	patch := map[string]any{"status": "published"}
	for _, key := range []string{"publishedUrl", "publishedAt", "metrics", "reviewNotes", "externalId"} {
		if v, ok := obj[key]; ok {
			patch[key] = v
		}
	}
	merged := map[string]any{"id": id}
	for k, v := range patch {
		merged[k] = v
	}
	_ = current
	// reuse update logic via direct exec
	status := "published"
	metrics := string(current.Metrics)
	if raw, ok := patch["metrics"]; ok {
		data, _ := json.Marshal(raw)
		metrics = string(data)
	}
	notes := current.ReviewNotes
	if v, ok := patch["reviewNotes"].(string); ok {
		notes = v
	}
	publishedURL := current.PublishedURL
	if v, ok := patch["publishedUrl"].(string); ok {
		publishedURL = &v
	}
	publishedAt := current.PublishedAt
	if v, ok := patch["publishedAt"].(string); ok {
		publishedAt = &v
	}
	if _, err := s.Store.DB.Exec(
		`UPDATE publish_records SET status = ?, published_url = ?, published_at = ?, metrics_json = ?, review_notes = ?, updated_at = ? WHERE id = ?`,
		status, publishedURL, publishedAt, metrics, notes, store.NowISO(), id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	record, _ := s.getPublishRecord(id)
	writeOK(w, record)
}
