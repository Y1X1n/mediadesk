package api

import (
	stdhtml "html"
	"regexp"
	"strings"
	"unicode/utf8"
)

// ExtractedPage mirrors the upstream research/readability result shape.
type ExtractedPage struct {
	CanonicalURL    string  `json:"canonicalUrl"`
	Title           string  `json:"title"`
	Author          string  `json:"author"`
	PublishedAt     *string `json:"publishedAt"`
	Excerpt         string  `json:"excerpt"`
	ContentMarkdown string  `json:"contentMarkdown"`
	CharCount       int     `json:"charCount"`
}

func decodeHTMLEntities(text string) string {
	return strings.ReplaceAll(stdhtml.UnescapeString(text), "\u00a0", " ")
}

var noiseTags = []string{"script", "style", "noscript", "svg", "iframe", "form", "nav", "aside", "footer", "header"}

func stripHTMLNoise(html string) string {
	out := regexp.MustCompile(`(?s)<!--.*?-->`).ReplaceAllString(html, "")
	for _, tag := range noiseTags {
		out = regexp.MustCompile(`(?i)(?s)<`+tag+`\b[^>]*>.*?</`+tag+`>`).ReplaceAllString(out, "")
		out = regexp.MustCompile(`(?i)<`+tag+`\b[^>]*/>`).ReplaceAllString(out, "")
	}
	return out
}

func htmlTextLength(fragment string) int {
	text := decodeHTMLEntities(regexp.MustCompile(`<[^>]+>`).ReplaceAllString(fragment, " "))
	text = regexp.MustCompile(`\s+`).ReplaceAllString(text, " ")
	return len([]rune(strings.TrimSpace(text)))
}

func extractBalancedDiv(html, identifier string) *string {
	opening := regexp.MustCompile(`(?i)<div[^>]*(?:id|class)=["'][^"']*` + regexp.QuoteMeta(identifier) + `[^"']*["'][^>]*>`).FindStringIndex(html)
	if opening == nil {
		return nil
	}
	start := opening[1]
	depth := 1
	tagPattern := regexp.MustCompile(`(?i)<div\b[^>]*>|</div>`)
	for _, loc := range tagPattern.FindAllStringIndex(html[start:], -1) {
		tag := html[start+loc[0] : start+loc[1]]
		if strings.HasPrefix(tag, "</") {
			depth--
		} else {
			depth++
		}
		if depth == 0 {
			s := html[start : start+loc[0]]
			return &s
		}
	}
	return nil
}

func extractByTag(html, tag string) *string {
	m := regexp.MustCompile(`(?i)(?s)<` + tag + `\b[^>]*>(.*?)</` + tag + `>`).FindStringSubmatch(html)
	if m == nil {
		return nil
	}
	return &m[1]
}

func metaContent(html string, patterns []*regexp.Regexp) string {
	for _, pattern := range patterns {
		m := pattern.FindStringSubmatch(html)
		if m != nil && len(m) > 1 && strings.TrimSpace(m[1]) != "" {
			return decodeHTMLEntities(strings.TrimSpace(m[1]))
		}
	}
	return ""
}

func htmlToMarkdown(fragment string) string {
	out := fragment
	out = regexp.MustCompile(`(?i)<br\s*/?>`).ReplaceAllString(out, "\n")
	for level := 1; level <= 4; level++ {
		prefix := strings.Repeat("#", level)
		re := regexp.MustCompile(`(?i)(?s)<h` + fmtInt(level) + `\b[^>]*>(.*?)</h` + fmtInt(level) + `>`)
		out = re.ReplaceAllString(out, "\n"+prefix+" $1\n")
	}
	out = regexp.MustCompile(`(?i)<li\b[^>]*>`).ReplaceAllString(out, "\n- ")
	out = regexp.MustCompile(`(?i)</li>`).ReplaceAllString(out, "\n")
	out = regexp.MustCompile(`(?i)<p\b[^>]*>`).ReplaceAllString(out, "\n")
	out = regexp.MustCompile(`(?i)</p>`).ReplaceAllString(out, "\n\n")
	out = regexp.MustCompile(`(?i)<blockquote\b[^>]*>`).ReplaceAllString(out, "\n> ")
	out = regexp.MustCompile(`(?i)</blockquote>`).ReplaceAllString(out, "\n")
	out = regexp.MustCompile(`<[^>]+>`).ReplaceAllString(out, "")
	out = decodeHTMLEntities(out)
	out = regexp.MustCompile(`[ \t]+\n`).ReplaceAllString(out, "\n")
	out = regexp.MustCompile(`\n{3,}`).ReplaceAllString(out, "\n\n")
	return strings.TrimSpace(out)
}

func fmtInt(v int) string {
	return string(rune('0' + v))
}

// extractReadableContent 是上游 research/readability.ts 的 Go 移植：
// 剔除噪声 → 指定容器/正文标签候选 → 文字密度择优 → Markdown 化。
func extractReadableContent(html, url string) ExtractedPage {
	if utf8.RuneCountInString(html) > 3_000_000 {
		html = string([]rune(html)[:3_000_000])
	}
	cleaned := stripHTMLNoise(html)
	type candidate struct {
		html  string
		score int
		label string
	}
	candidates := []candidate{}
	push := func(content *string, label string) {
		if content == nil {
			return
		}
		length := htmlTextLength(*content)
		paragraphs := len(regexp.MustCompile(`(?i)</(?:p|div|li|h[1-6])>`).FindAllString(*content, -1))
		if length > 80 {
			candidates = append(candidates, candidate{html: *content, score: length + paragraphs*30, label: label})
		}
	}
	for _, identifier := range []string{"js_content", "RichText", "markdown-body", "article-content", "post-content", "article-body", "content"} {
		push(extractBalancedDiv(cleaned, identifier), identifier)
	}
	push(extractByTag(cleaned, "article"), "article")
	push(extractByTag(cleaned, "main"), "main")
	bodyPtr := extractByTag(cleaned, "body")
	body := cleaned
	if bodyPtr != nil {
		body = *bodyPtr
	}
	push(&body, "body")
	bestIdx := -1
	for i := range candidates {
		if bestIdx < 0 || candidates[i].score > candidates[bestIdx].score {
			bestIdx = i
		}
	}
	bodyLength := htmlTextLength(body)
	mainHTML := body
	if bestIdx >= 0 {
		best := candidates[bestIdx]
		if best.label == "body" || htmlTextLength(best.html) >= bodyLength*20/100 {
			mainHTML = best.html
		}
	}
	contentMarkdown := htmlToMarkdown(mainHTML)
	title := metaContent(cleaned, []*regexp.Regexp{
		regexp.MustCompile(`(?i)<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']`),
		regexp.MustCompile(`(?i)<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']`),
		regexp.MustCompile(`(?i)(?s)<title[^>]*>(.*?)</title>`),
	})
	if title == "" {
		title = "未命名页面"
	}
	author := metaContent(cleaned, []*regexp.Regexp{
		regexp.MustCompile(`(?i)<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']`),
		regexp.MustCompile(`(?i)<meta[^>]+property=["']article:author["'][^>]+content=["']([^"']+)["']`),
		regexp.MustCompile(`(?i)(?s)<span[^>]+id=["']js_name["'][^>]*>(.*?)</span>`),
	})
	published := metaContent(cleaned, []*regexp.Regexp{
		regexp.MustCompile(`(?i)<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']`),
		regexp.MustCompile(`(?i)<time[^>]+datetime=["']([^"']+)["']`),
		regexp.MustCompile(`(?i)(?s)<em[^>]+id=["']publish_time["'][^>]*>(.*?)</em>`),
	})
	canonical := metaContent(cleaned, []*regexp.Regexp{
		regexp.MustCompile(`(?i)<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']`),
		regexp.MustCompile(`(?i)<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']`),
	})
	if canonical == "" {
		canonical = url
	}
	// js_name / publish_time 命中时内容可能带标签，去标签更干净
	author = strings.TrimSpace(regexp.MustCompile(`<[^>]+>`).ReplaceAllString(author, ""))
	published = strings.TrimSpace(regexp.MustCompile(`<[^>]+>`).ReplaceAllString(published, ""))
	excerptRunes := []rune(contentMarkdown)
	if len(excerptRunes) > 180 {
		excerptRunes = excerptRunes[:180]
	}
	page := ExtractedPage{
		CanonicalURL: canonical, Title: title, Author: author,
		Excerpt: string(excerptRunes), ContentMarkdown: contentMarkdown,
		CharCount: len([]rune(contentMarkdown)),
	}
	if published != "" {
		page.PublishedAt = &published
	}
	return page
}
