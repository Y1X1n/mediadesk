package analytics

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// FeishuCard renders plain text as a Feishu interactive card: first line is
// the title (leading emoji picks the theme), platform status lines become
// colored rows, everything else goes into markdown sections.
func FeishuCard(text string, now time.Time) map[string]any {
	lines := strings.Split(text, "\n")
	for i := range lines {
		lines[i] = strings.TrimSpace(lines[i])
	}
	headline := "MediaDesk"
	if len(lines) > 0 && lines[0] != "" {
		headline = lines[0]
		lines = lines[1:]
	}
	pivot := strings.LastIndex(headline, "|")
	if pivot < 0 {
		pivot = strings.LastIndex(headline, "｜")
	}
	title := headline
	subtitle := ""
	if pivot > 0 {
		title = strings.TrimSpace(headline[:pivot])
		subtitle = strings.TrimSpace(headline[pivot+1:])
	}

	elements := []any{}
	var textBuf []string
	var statusBuf []platformLineRow
	flushText := func() {
		if len(textBuf) > 0 {
			joined := []string{}
			for _, l := range textBuf {
				joined = append(joined, linkify(l))
			}
			elements = append(elements, map[string]any{"tag": "markdown", "content": strings.Join(joined, "\n")})
			textBuf = nil
		}
	}
	flushStatus := func() {
		if len(statusBuf) == 0 {
			return
		}
		rows := []string{}
		for _, row := range statusBuf {
			detail := ""
			if row.detail != "" {
				d := row.detail
				if len([]rune(d)) > 46 {
					d = string([]rune(d)[:46]) + "…"
				}
				detail = "\u3000<font color='grey'>" + escapeHTML(d) + "</font>"
			}
			linkPart := ""
			if row.url != "" {
				linkPart = "\u3000[打开](" + row.url + ")"
			}
			rows = append(rows, fmt.Sprintf("**%s**\u3000<font color='%s'>%s</font>%s%s",
				row.platform, stateColor(row.state), escapeHTML(row.state), detail, linkPart))
		}
		elements = append(elements, map[string]any{"tag": "markdown", "content": strings.Join(rows, "\n")})
		statusBuf = nil
	}
	for _, line := range lines {
		if line == "" {
			flushText()
			flushStatus()
			continue
		}
		if row, ok := parsePlatformLine(line); ok {
			flushText()
			statusBuf = append(statusBuf, row)
		} else {
			flushStatus()
			textBuf = append(textBuf, line)
		}
	}
	flushText()
	flushStatus()
	if len(elements) == 0 {
		elements = append(elements, map[string]any{"tag": "markdown", "content": linkify(headline)})
	}
	elements = append(elements, map[string]any{"tag": "hr"})
	pad := func(n int) string { return fmt.Sprintf("%02d", n) }
	stamp := fmt.Sprintf("%s-%s %s:%s", pad(int(now.Month())), pad(now.Day()), pad(now.Hour()), pad(now.Minute()))
	elements = append(elements, map[string]any{
		"tag": "note",
		"elements": []any{
			map[string]any{"tag": "plain_text", "content": "MediaDesk · " + stamp},
		},
	})
	header := map[string]any{
		"template": headerColor(headline),
		"title":    map[string]any{"tag": "plain_text", "content": truncateRunes(title, 80)},
	}
	if subtitle != "" {
		header["subtitle"] = map[string]any{"tag": "plain_text", "content": truncateRunes(subtitle, 80)}
	}
	return map[string]any{
		"config":   map[string]any{"wide_screen_mode": true},
		"header":   header,
		"elements": elements,
	}
}

type platformLineRow struct{ platform, state, detail, url string }

func parsePlatformLine(line string) (platformLineRow, bool) {
	// Format: 平台：状态（详情）链接 — implemented with plain string scanning.
	for _, name := range []string{"B站", "小红书", "抖音", "视频号", "YouTube", "X", "知识站"} {
		prefix := name + "："
		if !strings.HasPrefix(line, prefix) {
			continue
		}
		rest := strings.TrimSpace(strings.TrimPrefix(line, prefix))
		// split state from detail/link
		state := rest
		detail := ""
		url := ""
		if idx := strings.IndexAny(rest, "（("); idx >= 0 {
			state = strings.TrimSpace(rest[:idx])
			rest2 := rest[idx:]
			closeIdx := strings.IndexAny(rest2, "）)")
			if closeIdx > 0 {
				detail = rest2[1:closeIdx]
				rest = strings.TrimSpace(rest2[closeIdx+1:])
			}
		}
		if fields := strings.Fields(state); len(fields) > 0 {
			state = fields[0]
		}
		if strings.HasPrefix(rest, "http") {
			url = strings.Fields(rest)[0]
		}
		return platformLineRow{platform: name, state: state, detail: detail, url: url}, true
	}
	return platformLineRow{}, false
}

func headerColor(title string) string {
	switch {
	case strings.HasPrefix(title, "✅") || strings.HasPrefix(title, "🎉"):
		return "green"
	case strings.HasPrefix(title, "👉") || strings.HasPrefix(title, "⏰"):
		return "orange"
	case strings.HasPrefix(title, "❌"):
		return "red"
	case strings.HasPrefix(title, "⚠️"):
		return "yellow"
	case strings.HasPrefix(title, "🩺"):
		return "turquoise"
	case strings.HasPrefix(title, "📊") || strings.HasPrefix(title, "📈"):
		return "purple"
	case strings.HasPrefix(title, "🌐") || strings.HasPrefix(title, "🗓"):
		return "indigo"
	case strings.HasPrefix(title, "📋") || strings.HasPrefix(title, "🔗"):
		return "wathet"
	default:
		return "blue"
	}
}

func stateColor(state string) string {
	switch {
	case strings.Contains(state, "已发布") || strings.Contains(state, "已上线"):
		return "green"
	case strings.Contains(state, "已定时") || strings.Contains(state, "已填好"):
		return "blue"
	case strings.Contains(state, "待你点发布"):
		return "orange"
	case strings.Contains(state, "异常") || strings.Contains(state, "未登录") || strings.Contains(state, "失败"):
		return "red"
	default:
		return "grey"
	}
}

func escapeHTML(s string) string {
	s = strings.ReplaceAll(s, "<", "&lt;")
	s = strings.ReplaceAll(s, ">", "&gt;")
	return s
}

func linkify(text string) string {
	escaped := escapeHTML(text)
	var out strings.Builder
	rest := escaped
	for {
		start := strings.Index(rest, "http")
		if start < 0 {
			out.WriteString(rest)
			break
		}
		// find scheme start
		schemeStart := start
		for schemeStart < len(rest) {
			if strings.HasPrefix(rest[schemeStart:], "https://") || strings.HasPrefix(rest[schemeStart:], "http://") {
				break
			}
			schemeStart++
			if schemeStart >= len(rest) {
				break
			}
		}
		if schemeStart >= len(rest) {
			out.WriteString(rest)
			break
		}
		out.WriteString(rest[:schemeStart])
		end := schemeStart
		for end < len(rest) {
			r := []rune(rest[end:])
			if len(r) == 0 {
				break
			}
			c := r[0]
			if c == ' ' || c == '\t' || c == '；' || c == ';' || c == '，' || c == ',' || c == '）' || c == ')' {
				break
			}
			end += len(string(c))
		}
		rawURL := rest[schemeStart:end]
		label := rawURL
		label = strings.TrimPrefix(label, "https://")
		label = strings.TrimPrefix(label, "http://")
		label = strings.TrimPrefix(label, "www.")
		if len([]rune(label)) > 42 {
			label = string([]rune(label)[:42]) + "…"
		}
		out.WriteString("[" + label + "](" + rawURL + ")")
		rest = rest[end:]
	}
	return out.String()
}

func IsFeishuWebhook(webhook string) bool {
	u, err := url.Parse(webhook)
	return err == nil && u.Scheme == "https" && u.Hostname() == "open.feishu.cn"
}

func postFeishuJSON(client *http.Client, webhook string, body any) (map[string]any, error) {
	data, _ := json.Marshal(body)
	resp, err := client.Post(webhook, "application/json", bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var reply map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&reply)
	if reply == nil {
		reply = map[string]any{}
	}
	return reply, nil
}

// NotifyFeishu sends a card, falling back to plain text when rejected.
// It never returns an error (mirrors the fire-and-forget notification contract).
func NotifyFeishu(text, webhook string) (sent bool, fallback bool) {
	if webhook == "" || !IsFeishuWebhook(webhook) {
		return false, false
	}
	client := &http.Client{Timeout: 10 * time.Second}
	reply, err := postFeishuJSON(client, webhook, map[string]any{
		"msg_type": "interactive",
		"card":     FeishuCard(text, time.Now()),
	})
	if err != nil {
		return false, false
	}
	if code, ok := reply["code"].(float64); ok && code != 0 {
		fallback = true
		reply, err = postFeishuJSON(client, webhook, map[string]any{
			"msg_type": "text",
			"content":  map[string]any{"text": text},
		})
		if err != nil {
			return false, fallback
		}
	}
	if code, ok := reply["code"].(float64); ok && code != 0 {
		return false, fallback
	}
	return true, fallback
}

// TestFeishuWebhook exposes the post path with an injected client for tests.
func TestFeishuWebhook(webhook string, client *http.Client) (bool, string) {
	if webhook == "" {
		return false, "先填 webhook"
	}
	if !IsFeishuWebhook(webhook) {
		return false, "Webhook 必须是 open.feishu.cn 的 https 地址。"
	}
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	reply, err := postFeishuJSON(client, webhook, map[string]any{
		"msg_type": "text",
		"content":  map[string]any{"text": "MediaDesk · 集成测试 ✅\n这是一条从 MediaDesk 发出的测试消息。"},
	})
	if err != nil {
		return false, err.Error()
	}
	if code, ok := reply["code"].(float64); ok && code != 0 {
		if msg, ok := reply["msg"].(string); ok && msg != "" {
			return false, msg
		}
		return false, "飞书返回错误"
	}
	return true, ""
}
