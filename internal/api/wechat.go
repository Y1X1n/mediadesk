package api

import (
	"archive/zip"
	"bytes"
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
	if len(appID) <= 10 {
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
	wechatConfigMu.Lock()
	defer wechatConfigMu.Unlock()
	appID, appSecret, err := s.parseWechatConfig(argObject(args, 0))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	if err := s.saveWechatPair(appID, appSecret); err != nil {
		s.writeErr(w, "ERR_IO", "本机配置写入失败。")
		return
	}
	s.handleWechatInfo(w)
}

func (s *Server) renderWechatArticle(input map[string]any) (map[string]any, projectRow, string, error) {
	projectID := strField(input, "projectId")
	project, err := s.getProject(projectID)
	if err != nil {
		return nil, project, "", fmt.Errorf("项目不存在")
	}
	markdown := strField(input, "markdown")
	if markdown == "" || input["expectedScript"] != nil {
		markdown, err = s.publishSource(project, input["expectedScript"])
		if err != nil {
			return nil, project, "", err
		}
	}
	theme := wechatThemeByID(strFieldDef(input, "themeId", "ink"))
	title := strField(input, "title")
	// Replace only a leading manuscript heading. Keep later section headings and
	// never change script.md when editing the publication title.
	content := strings.TrimLeft(markdown, " \t\r\n")
	if first, rest, _ := strings.Cut(content, "\n"); strings.HasPrefix(first, "# ") {
		if title == "" {
			title = strings.TrimSpace(first[2:])
		}
		content = rest
	}
	if title == "" {
		title = project.Title
	}
	digest := strField(input, "digest")
	plain := strings.TrimSpace(title + " " + stripMarkdownText(content))
	if digest == "" {
		runes := []rune(plain)
		if len(runes) > 100 {
			digest = string(runes[:100])
		} else {
			digest = plain
		}
	}
	heading := fmt.Sprintf(`<h1 style="font-size:%s;color:%s;margin:24px 0 10px;line-height:1.4;">%s</h1><div style="width:46px;height:3px;border-radius:2px;background:%s;margin:0 0 14px;"></div>`, theme.TitleSize, theme.Text, escapeHTMLText(title), theme.Accent)
	body := heading + renderWechatBody(content, theme)
	html := fmt.Sprintf(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>%s</title></head><body style="margin:0;background:%s;font-family:%s;color:%s;"><section style="max-width:677px;margin:0 auto;padding:24px 20px 40px;font-size:%s;">%s</section></body></html>`,
		escapeHTMLText(title), theme.Background, theme.FontFamily, theme.Text, theme.BodySize, body)
	return map[string]any{
		"title": title, "digest": digest, "html": sanitizeHTML(html),
		"htmlBody": sanitizeHTML(body), "themeId": theme.ID, "plainText": plain,
	}, project, markdown, nil
}

func (s *Server) handlePublishThemes(w http.ResponseWriter) {
	writeOK(w, wechatThemes)
}

func (s *Server) handleWechatRender(w http.ResponseWriter, args []json.RawMessage) {
	result, _, _, err := s.renderWechatArticle(argObject(args, 0))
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

// Every record owns a distinct directory. Report success only after the ZIP
// central directory and file are closed, including on a same-second retry.
func writePublishBundle(projectDir, platform string, files map[string][]byte) (string, error) {
	base := filepath.Join(projectDir, "exports")
	if err := os.MkdirAll(base, 0o755); err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp(base, platform+"_"+timestampName()+"_")
	if err != nil {
		return "", err
	}
	out, err := os.OpenFile(dir+".zip", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		_ = os.Remove(dir)
		return "", err
	}
	ok := false
	defer func() {
		if !ok {
			_ = os.Remove(dir + ".zip")
			_ = os.RemoveAll(dir)
		}
	}()
	zw := zip.NewWriter(out)
	for name, data := range files {
		rel := filepath.FromSlash(name)
		if !filepath.IsLocal(rel) {
			err = fmt.Errorf("导出文件名无效")
			break
		}
		dest := filepath.Join(dir, rel)
		if err = os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			break
		}
		if err = os.WriteFile(dest, data, 0o644); err != nil {
			break
		}
		entry, createErr := zw.Create(name)
		if createErr != nil {
			err = createErr
			break
		}
		if _, err = entry.Write(data); err != nil {
			break
		}
	}
	if closeErr := zw.Close(); err == nil {
		err = closeErr
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return "", err
	}
	ok = true
	return "exports/" + filepath.Base(dir), nil
}

func (s *Server) handleWechatExportHtml(w http.ResponseWriter, args []json.RawMessage) {
	input := argObject(args, 0)
	result, project, markdown, err := s.renderWechatArticle(input)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	htmlText, _ := result["html"].(string)
	// Use the same source for the preview and its bundled images.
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
			images["images/"+base] = data
			htmlText = strings.ReplaceAll(htmlText, escapeHTMLText(src), "images/"+base)
		}
	}
	images["index.html"] = []byte(htmlText)
	images["article.json"], _ = json.MarshalIndent(map[string]any{
		"title": result["title"], "digest": result["digest"], "themeId": result["themeId"],
	}, "", "  ")
	exportRel, err := writePublishBundle(dir, "wechat", images)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	htmlRelPath := exportRel + "/index.html"
	zipRelPath := exportRel + ".zip"
	writeOK(w, map[string]any{
		"htmlRelPath": htmlRelPath, "zipRelPath": zipRelPath, "title": result["title"],
	})
}

var globalWechatTokenCache = &wechatTokenCache{}

func (s *Server) selectedWechatCover(project projectRow, id string) (string, error) {
	asset, err := s.getAsset(id)
	if err != nil || asset.ProjectID != project.ID || (asset.Kind != "cover" && asset.Kind != "image") || !filepath.IsLocal(asset.RelPath) {
		return "", fmt.Errorf("请先选择当前项目中的有效封面图")
	}
	path, err := s.assetAbsolutePath(asset)
	if err != nil {
		return "", err
	}
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		return "", fmt.Errorf("封面文件不可用，请重新选择")
	}
	return path, nil
}

func (s *Server) handleWechatPushDraft(w http.ResponseWriter, args []json.RawMessage) {
	input := argObject(args, 0)
	result, project, markdown, err := s.renderWechatArticle(input)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	coverPath, err := s.selectedWechatCover(project, strField(input, "coverAssetId"))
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
	dir, _ := s.projectDir(project.FolderRelPath)
	htmlText, _ := result["html"].(string)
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
		}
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
