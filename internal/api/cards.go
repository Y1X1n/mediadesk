package api

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"mediadesk-go/internal/store"
)

type CardSlide struct {
	Index        int      `json:"index"`
	Kind         string   `json:"kind"`
	Kicker       string   `json:"kicker"`
	Heading      string   `json:"heading"`
	Body         string   `json:"body"`
	Bullets      []string `json:"bullets"`
	HighlightBox string   `json:"highlightBox"`
	Footnote     string   `json:"footnote"`
	ImageDataURL *string  `json:"imageDataUrl,omitempty"`
}

type CardDeck struct {
	Revision      string `json:"revision"`
	rawSlides     string
	ID            string      `json:"id"`
	ProjectID     *string     `json:"projectId"`
	AccountID     *string     `json:"accountId"`
	Title         string      `json:"title"`
	DeckType      string      `json:"deckType"`
	ThemeID       string      `json:"themeId"`
	PublishStatus string      `json:"publishStatus"`
	Slides        []CardSlide `json:"slides"`
	ExportDirRel  *string     `json:"exportDirRelPath"`
	CreatedAt     string      `json:"createdAt"`
	UpdatedAt     string      `json:"updatedAt"`
}

type cardTheme struct {
	ID, Name, Desc                           string
	BG, CardBG, Ink, Sub, Accent, AccentSoft string
	Border                                   string
	IsDark                                   bool
}

var cardThemes = map[string]cardTheme{
	"editorial_paper": {"editorial_paper", "纸感杂志", "暖米纸底 · 出版级留白与陶橙点缀", "#F7F4EE", "#FFFDF9", "#1C1917", "#57534E", "#C96442", "#F9ECE6", "#E5DFD5", false},
	"swiss_minimal":   {"swiss_minimal", "瑞士极简", "高对比黑白秩序 · 醒目序号与粗横线", "#FFFFFF", "#F8FAFC", "#0F172A", "#475569", "#0F172A", "#E2E8F0", "#CBD5E1", false},
	"warm_spark":      {"warm_spark", "暖橙笔记", "小绿书爆款干货风 · 奶油底配暖橙高亮", "#FFFBF5", "#FFFFFF", "#1E293B", "#475569", "#EA580C", "#FFF7ED", "#FED7AA", false},
	"ink_tech":        {"ink_tech", "墨黑极客", "深石墨黑 · 适合 AI 工具与效率教程", "#0F172A", "#1E293B", "#F8FAFC", "#94A3B8", "#38BDF8", "#0C4A6E", "#334155", true},
	"fresh_tutorial":  {"fresh_tutorial", "清爽教程", "淡雾灰底 · 清晰步骤卡与翡翠绿提示", "#F1F5F9", "#FFFFFF", "#0F172A", "#475569", "#047857", "#ECFDF5", "#CBD5E1", false},
}

func cardThemeByID(id string) cardTheme {
	if t, ok := cardThemes[id]; ok {
		return t
	}
	return cardThemes["editorial_paper"]
}

func parseSlides(raw string) []CardSlide {
	var holder struct {
		Slides []CardSlide `json:"slides"`
	}
	if json.Unmarshal([]byte(raw), &holder) == nil && holder.Slides != nil {
		return holder.Slides
	}
	var direct []CardSlide
	if json.Unmarshal([]byte(raw), &direct) == nil && direct != nil {
		return direct
	}
	return []CardSlide{}
}

func scanDeck(row interface{ Scan(dest ...any) error }) (CardDeck, error) {
	var d CardDeck
	var projectID, accountID, exportDir sql.NullString
	var slidesRaw string
	err := row.Scan(&d.ID, &projectID, &accountID, &d.Title, &d.DeckType, &d.ThemeID,
		&d.PublishStatus, &slidesRaw, &exportDir, &d.CreatedAt, &d.UpdatedAt)
	if err != nil {
		return d, err
	}
	d.ProjectID = scanNullableString(projectID)
	d.AccountID = scanNullableString(accountID)
	d.ExportDirRel = scanNullableString(exportDir)
	d.Slides = parseSlides(slidesRaw)
	d.rawSlides = slidesRaw
	// Content, not the last PNG path or a millisecond clock, identifies what was edited.
	body, _ := json.Marshal([]string{d.ID, d.Title, d.ThemeID, d.PublishStatus, slidesRaw})
	d.Revision = fmt.Sprintf("%x", sha256.Sum256(body))
	for i := range d.Slides {
		d.Slides[i].Index = i + 1
	}
	return d, nil
}

const deckColumns = `id, project_id, account_id, title, deck_type, theme_id, publish_status, cards_json, export_dir_rel_path, created_at, updated_at`

func (s *Server) getDeck(id string) (CardDeck, error) {
	return scanDeck(s.Store.DB.QueryRow(`SELECT `+deckColumns+` FROM card_decks WHERE id = ?`, id))
}

func cardsJSON(slides any) string {
	if slides == nil {
		slides = []CardSlide{}
	}
	data, _ := json.Marshal(map[string]any{"slides": slides})
	return string(data)
}

func (s *Server) handleCardsList(w http.ResponseWriter, args []json.RawMessage) {
	projectID := strField(argObject(args, 0), "projectId")
	query := `SELECT ` + deckColumns + ` FROM card_decks`
	var rows *sql.Rows
	var err error
	if projectID != "" {
		rows, err = s.Store.DB.Query(query+` WHERE project_id = ? ORDER BY updated_at DESC`, projectID)
	} else {
		rows, err = s.Store.DB.Query(query + ` ORDER BY updated_at DESC`)
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []CardDeck{}
	for rows.Next() {
		d, err := scanDeck(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, d)
	}
	writeOK(w, out)
}

func (s *Server) handleCardsGet(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	deck, err := s.getDeck(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "贴图作品不存在。")
		return
	}
	writeOK(w, deck)
}

func decodeSlides(obj map[string]any) []CardSlide {
	raw, ok := obj["slides"]
	if !ok {
		return nil
	}
	data, _ := json.Marshal(raw)
	var slides []CardSlide
	if json.Unmarshal(data, &slides) != nil {
		return nil
	}
	for i := range slides {
		if slides[i].Bullets == nil {
			slides[i].Bullets = []string{}
		}
		if slides[i].Kind == "" {
			if i == 0 {
				slides[i].Kind = "cover"
			} else {
				slides[i].Kind = "step"
			}
		}
		slides[i].Index = i + 1
	}
	return slides
}

func (s *Server) handleCardsCreate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	title := strings.TrimSpace(strField(obj, "title"))
	projectID := optStringPtr(obj, "projectId")
	if title == "" && projectID != nil {
		if p, err := s.getProject(*projectID); err == nil {
			title = p.Title
		}
	}
	if title == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "贴图标题不能为空。")
		return
	}
	themeID := strFieldDef(obj, "themeId", "editorial_paper")
	slides := decodeSlides(obj)
	if len(slides) == 0 {
		slides = []CardSlide{{
			Index: 1, Kind: "cover", Kicker: "COVER", Heading: title,
			Body: "", Bullets: []string{},
		}}
	}
	now := store.NowISO()
	id := newUUID()
	if _, err := s.Store.DB.Exec(
		`INSERT INTO card_decks (id, project_id, account_id, title, deck_type, theme_id, publish_status, cards_json, export_dir_rel_path, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, NULL, ?, ?)`,
		id, projectID, optStringPtr(obj, "accountId"), title,
		strFieldDef(obj, "deckType", "cards"), themeID, cardsJSON(slides), now, now); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	deck, _ := s.getDeck(id)
	writeOK(w, deck)
}

const cardVersionMatch = `id = ? AND title = ? AND theme_id = ? AND publish_status = ? AND cards_json = ?`

func (s *Server) cardConflict(w http.ResponseWriter) {
	s.writeErr(w, "ERR_CONFLICT", "这组贴图在另一处有更新。当前编辑已保留，请另存副本或重新读取。")
}

func (s *Server) checkCardRevision(w http.ResponseWriter, obj map[string]any, d CardDeck) bool {
	if rev, present := obj["expectedRevision"]; present && rev != d.Revision {
		s.cardConflict(w)
		return false
	}
	return true
}

// Check and return the written row atomically; a delayed generation must not
// replace a newer manual edit, even if both updates happened in the same ms.
func (s *Server) writeCardVersion(w http.ResponseWriter, d CardDeck, title, theme, status, slides string) {
	next, err := scanDeck(s.Store.DB.QueryRow(
		`UPDATE card_decks SET title=?,theme_id=?,publish_status=?,cards_json=?,updated_at=? WHERE `+cardVersionMatch+` RETURNING `+deckColumns,
		title, theme, status, slides, store.NowISO(), d.ID, d.Title, d.ThemeID, d.PublishStatus, d.rawSlides))
	if err == sql.ErrNoRows {
		s.cardConflict(w)
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, next)
}

func (s *Server) handleCardsUpdate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	current, err := s.getDeck(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "贴图作品不存在。")
		return
	}
	if !s.checkCardRevision(w, obj, current) {
		return
	}
	title := current.Title
	if v, ok := obj["title"].(string); ok && strings.TrimSpace(v) != "" {
		title = v
	}
	themeID := current.ThemeID
	if v, ok := obj["themeId"].(string); ok && v != "" {
		themeID = v
	}
	status := current.PublishStatus
	if v, ok := obj["publishStatus"].(string); ok && v != "" {
		status = v
	}
	slides := current.Slides
	if decoded := decodeSlides(obj); decoded != nil {
		slides = decoded
	}
	s.writeCardVersion(w, current, title, themeID, status, cardsJSON(slides))
}

func (s *Server) handleCardsDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	d, err := s.getDeck(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "贴图作品不存在。")
		return
	}
	if !s.checkCardRevision(w, argObject(args, 0), d) {
		return
	}
	res, err := s.Store.DB.Exec(`DELETE FROM card_decks WHERE `+cardVersionMatch, d.ID, d.Title, d.ThemeID, d.PublishStatus, d.rawSlides)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		s.cardConflict(w)
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

const cardCSS = `*{box-sizing:border-box;}
html,body{margin:0;padding:0;font-family:'PingFang SC','Microsoft YaHei','Segoe UI',system-ui,sans-serif;-webkit-font-smoothing:antialiased;}
.card{width:540px;height:720px;padding:40px 36px 32px;display:flex;flex-direction:column;overflow:hidden;position:relative;}
.card>*{flex-shrink:0;min-width:0;max-width:100%;overflow-wrap:anywhere;}
.card p,.card h1,.card h2,.bullet-text,.card .foot span {white-space:pre-wrap;}
.head-row .page,.foot span:last-child{flex:none;}
.kicker{display:inline-flex;align-items:center;gap:6px;min-height:26px;padding:0 11px;border-radius:999px;font-size:11px;font-weight:600;letter-spacing:0.04em;align-self:flex-start;margin-bottom:18px;}
.head-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;}
.page{font-family:'Cascadia Mono',Consolas,monospace;font-size:11px;letter-spacing:0.04em;}
.rule{height:2px;width:46px;margin:16px 0 0;}
.foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:18px;padding-top:12px;font-size:10px;}
.bullet{display:flex;gap:10px;align-items:flex-start;border-radius:10px;padding:9px 12px;margin-bottom:8px;}
.bullet-num{flex:0 0 auto;font-family:'Cascadia Mono',Consolas,monospace;font-size:11px;padding-top:1px;}
.bullet-text{font-size:14px;line-height:1.55;}`

func renderSlideCard(slide CardSlide, theme cardTheme, total int) string {
	isCover := slide.Kind == "cover"
	var b strings.Builder
	b.WriteString(fmt.Sprintf(`<div class="card" style="background:%s;">`, theme.CardBG))
	if isCover {
		kicker := slide.Kicker
		if kicker == "" {
			kicker = "COVER"
		}
		b.WriteString(fmt.Sprintf(`<div class="kicker" style="background:%s;color:%s;">%s</div>`, theme.AccentSoft, theme.Accent, escapeHTMLText(kicker)))
		b.WriteString(fmt.Sprintf(`<h1 style="margin:0;font-size:38px;line-height:1.25;letter-spacing:-0.03em;font-weight:600;color:%s;">%s</h1>`, theme.Ink, escapeHTMLText(slide.Heading)))
	} else {
		b.WriteString(`<div class="head-row">`)
		b.WriteString(fmt.Sprintf(`<span class="kicker" style="background:%s;color:%s;margin:0;">%s</span>`, theme.AccentSoft, theme.Accent, escapeHTMLText(slide.Kicker)))
		b.WriteString(fmt.Sprintf(`<span class="page" style="color:%s;">P%02d / %02d</span></div>`, theme.Sub, slide.Index, total))
		b.WriteString(fmt.Sprintf(`<h2 style="margin:0;font-size:26px;line-height:1.35;letter-spacing:-0.01em;font-weight:600;color:%s;">%s</h2>`, theme.Ink, escapeHTMLText(slide.Heading)))
		b.WriteString(fmt.Sprintf(`<div class="rule" style="background:%s;"></div>`, theme.Accent))
	}
	if strings.TrimSpace(slide.Body) != "" {
		size := "14px"
		if isCover {
			size = "15px"
		}
		b.WriteString(fmt.Sprintf(`<p style="margin:12px 0 0;font-size:%s;line-height:1.75;color:%s;">%s</p>`, size, theme.Sub, escapeHTMLText(slide.Body)))
	}
	if slide.ImageDataURL != nil && *slide.ImageDataURL != "" {
		b.WriteString(fmt.Sprintf(`<div style="margin-top:14px;flex:0 0 auto;"><img src="%s" alt="" style="width:100%%;height:210px;object-fit:cover;border-radius:12px;display:block;" /></div>`, escapeHTMLText(*slide.ImageDataURL)))
	}
	if len(slide.Bullets) > 0 {
		b.WriteString(`<div style="margin-top:18px;">`)
		bg := "#FFFFFF"
		if theme.IsDark {
			bg = "rgba(248,250,252,0.06)"
		}
		for i, bullet := range slide.Bullets {
			b.WriteString(fmt.Sprintf(`<div class="bullet" style="background:%s;border:1px solid %s;"><span class="bullet-num" style="color:%s;">%02d</span><span class="bullet-text" style="color:%s;">%s</span></div>`,
				bg, theme.Border, theme.Accent, i+1, theme.Ink, escapeHTMLText(bullet)))
		}
		b.WriteString(`</div>`)
	}
	if strings.TrimSpace(slide.HighlightBox) != "" {
		b.WriteString(fmt.Sprintf(`<div style="margin-top:auto;background:%s;border:1px solid %s;border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.6;color:%s;">%s</div>`,
			theme.AccentSoft, theme.Border, theme.Ink, escapeHTMLText(slide.HighlightBox)))
	} else {
		b.WriteString(`<div style="margin-top:auto;"></div>`)
	}
	b.WriteString(fmt.Sprintf(`<div class="foot" style="border-top:1px solid %s;color:%s;"><span>%s</span><span style="font-family:'Cascadia Mono',Consolas,monospace;">MediaDesk</span></div>`,
		theme.Border, theme.Sub, escapeHTMLText(slide.Footnote)))
	b.WriteString(`</div>`)
	return b.String()
}

func renderSlideDocument(slide CardSlide, theme cardTheme, total int) string {
	return fmt.Sprintf(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:" /><style>*{box-sizing:border-box;}html,body{margin:0;padding:0;background:%s;font-family:'PingFang SC','Microsoft YaHei','Segoe UI',system-ui,sans-serif;-webkit-font-smoothing:antialiased;}%s</style></head><body>%s</body></html>`,
		theme.BG, cardCSS, renderSlideCard(slide, theme, total))
}

func (s *Server) handleCardsPreview(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	deck, err := s.getDeck(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "贴图作品不存在。")
		return
	}
	// Drafts use the same renderer as PNGs without persisting or changing a deck.
	obj := argObject(args, 0)
	if slides := decodeSlides(obj); slides != nil {
		deck.Slides = slides
	}
	theme := cardThemeByID(strFieldDef(obj, "themeId", deck.ThemeID))
	var cardsHTML strings.Builder
	for _, slide := range deck.Slides {
		cardsHTML.WriteString(renderSlideCard(slide, theme, len(deck.Slides)))
	}
	html := fmt.Sprintf(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:" /><style>*{box-sizing:border-box;}html,body{margin:0;padding:0;background:%s;font-family:'PingFang SC','Microsoft YaHei','Segoe UI',system-ui,sans-serif;-webkit-font-smoothing:antialiased;}%s</style></head><body>%s</body></html>`,
		theme.BG, cardCSS, cardsHTML.String())
	writeOK(w, map[string]any{"html": html})
}

func (s *Server) handleCardsExportMarkdown(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	deck, err := s.getDeck(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "贴图作品不存在。")
		return
	}
	if !s.checkCardRevision(w, argObject(args, 0), deck) {
		return
	}
	theme := cardThemeByID(deck.ThemeID)
	lines := []string{fmt.Sprintf("# %s", deck.Title), "", fmt.Sprintf("主题：%s · 共 %d 张", theme.Name, len(deck.Slides)), ""}
	for _, slide := range deck.Slides {
		lines = append(lines, fmt.Sprintf("\n## P%02d %s", slide.Index, slide.Heading))
		if slide.Kicker != "" {
			lines = append(lines, fmt.Sprintf("*%s*", slide.Kicker))
		}
		if slide.Body != "" {
			lines = append(lines, "", slide.Body)
		}
		for _, bullet := range slide.Bullets {
			lines = append(lines, "- "+bullet)
		}
		if slide.HighlightBox != "" {
			lines = append(lines, "", "> "+slide.HighlightBox)
		}
		if slide.Footnote != "" {
			lines = append(lines, "", "---\n"+slide.Footnote)
		}
	}
	writeOK(w, map[string]any{"markdown": strings.Join(lines, "\n")})
}
