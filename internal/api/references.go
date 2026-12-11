package api

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"

	"mediadesk-go/internal/store"
)

type Reference struct {
	ID              string  `json:"id"`
	Source          string  `json:"source"`
	SourceItemID    *string `json:"sourceItemId"`
	URL             *string `json:"url"`
	Title           string  `json:"title"`
	Author          string  `json:"author"`
	PublishedAt     *string `json:"publishedAt"`
	ObservedAt      string  `json:"observedAt"`
	Views           *int64  `json:"views"`
	Likes           *int64  `json:"likes"`
	Comments        *int64  `json:"comments"`
	Shares          *int64  `json:"shares"`
	Fans            *int64  `json:"fans"`
	ContentText     string  `json:"contentText"`
	IsStarred       bool    `json:"isStarred"`
	Deconstruct     any     `json:"deconstruct"`
	Platform        string  `json:"platform"`
	Category        string  `json:"category"`
	CoverURL        *string `json:"coverUrl"`
	DurationSec     *int64  `json:"durationSec"`
	Collects        *int64  `json:"collects"`
	Status          string  `json:"status"`
	Transcript      *string `json:"transcript"`
	DeepBreakdown   any     `json:"deepBreakdown"`
	CommentAnalysis any     `json:"commentAnalysis"`
	CreatedAt       string  `json:"createdAt"`
	UpdatedAt       string  `json:"updatedAt"`
	// Computed relative metrics (see computeReferenceMetrics).
	LowFanScore *float64 `json:"lowFanScore"`
	EngageRate  *float64 `json:"engageRate"`
	CollectRate *float64 `json:"collectRate"`
}

// computeReferenceMetrics derives relative scores from raw counters.
// Nil-safe: a metric is nil when its inputs are missing or the
// denominator is not positive.
func computeReferenceMetrics(r *Reference) {
	ratio := func(num, den *int64) *float64 {
		if num == nil || den == nil || *den <= 0 {
			return nil
		}
		v := float64(*num) / float64(*den)
		return &v
	}
	r.LowFanScore = ratio(r.Views, r.Fans)
	r.CollectRate = ratio(r.Collects, r.Likes)
	if r.Views != nil && *r.Views > 0 {
		var sum int64
		anyEngage := false
		for _, v := range []*int64{r.Likes, r.Comments, r.Collects, r.Shares} {
			if v != nil {
				sum += *v
				anyEngage = true
			}
		}
		if anyEngage {
			v := float64(sum) / float64(*r.Views)
			r.EngageRate = &v
		}
	}
}

// referenceSortOrder maps a frontend sort key to an ORDER BY clause.
// Ratio sorts push NULL/invalid denominators last.
func referenceSortOrder(sortKey string) string {
	switch sortKey {
	case "likes":
		return "(likes IS NULL) ASC, likes DESC, created_at DESC"
	case "collects":
		return "(collects IS NULL) ASC, collects DESC, created_at DESC"
	case "fans":
		return "(fans IS NULL) ASC, fans DESC, created_at DESC"
	case "lowfan":
		return "(views IS NULL OR fans IS NULL OR fans <= 0) ASC, (views * 1.0 / fans) DESC, created_at DESC"
	case "engage":
		return "(views IS NULL OR views <= 0) ASC, ((COALESCE(likes,0)+COALESCE(comments,0)+COALESCE(collects,0)+COALESCE(shares,0)) * 1.0 / views) DESC, created_at DESC"
	case "collectRate":
		return "(collects IS NULL OR likes IS NULL OR likes <= 0) ASC, (collects * 1.0 / likes) DESC, created_at DESC"
	default:
		return "created_at DESC"
	}
}

const referenceSelect = `id, source, source_item_id, url, title, author, published_at, observed_at,
	views, likes, comments, shares, fans, content_text, is_starred, deconstruct_json,
	platform, category, cover_url, duration_sec, collects, status,
	comment_analysis_json, deep_breakdown_json, created_at, updated_at`

func parseJSONOrNull(raw sql.NullString) any {
	if !raw.Valid || strings.TrimSpace(raw.String) == "" {
		return nil
	}
	var v any
	if json.Unmarshal([]byte(raw.String), &v) != nil {
		return nil
	}
	return v
}

func normalizeRefSource(source string) string {
	switch source {
	case "csv", "json", "deepseek_search", "url_fetch", "manual", "news", "laowangba":
		return source
	default:
		return "manual"
	}
}

func scanReference(row interface{ Scan(dest ...any) error }) (Reference, error) {
	var r Reference
	var sourceItemID, url, publishedAt, coverURL sql.NullString
	var views, likes, comments, shares, fans, durationSec, collects sql.NullInt64
	var starred int
	var deconstructRaw, commentRaw, deepRaw sql.NullString
	err := row.Scan(&r.ID, &r.Source, &sourceItemID, &url, &r.Title, &r.Author, &publishedAt,
		&r.ObservedAt, &views, &likes, &comments, &shares, &fans, &r.ContentText, &starred,
		&deconstructRaw, &r.Platform, &r.Category, &coverURL, &durationSec, &collects,
		&r.Status, &commentRaw, &deepRaw, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		return r, err
	}
	r.Source = normalizeRefSource(r.Source)
	r.SourceItemID = scanNullableString(sourceItemID)
	r.URL = scanNullableString(url)
	r.PublishedAt = scanNullableString(publishedAt)
	r.CoverURL = scanNullableString(coverURL)
	r.Views = scanNullableInt(views)
	r.Likes = scanNullableInt(likes)
	r.Comments = scanNullableInt(comments)
	r.Shares = scanNullableInt(shares)
	r.Fans = scanNullableInt(fans)
	r.DurationSec = scanNullableInt(durationSec)
	r.Collects = scanNullableInt(collects)
	r.IsStarred = starred != 0
	r.Deconstruct = parseJSONOrNull(deconstructRaw)
	r.CommentAnalysis = parseJSONOrNull(commentRaw)
	r.DeepBreakdown = parseJSONOrNull(deepRaw)
	if r.Platform == "" {
		r.Platform = "web"
	}
	if r.Category == "" {
		r.Category = "待分类"
	}
	if r.Status == "" {
		r.Status = "active"
	}
	transcript := r.ContentText
	r.Transcript = &transcript
	computeReferenceMetrics(&r)
	return r, nil
}

func (s *Server) getReference(id string) (Reference, error) {
	return scanReference(s.Store.DB.QueryRow(
		`SELECT `+referenceSelect+` FROM references_items WHERE id = ?`, id))
}

func (s *Server) listAllReferences() ([]Reference, error) {
	return s.queryReferencesWhere("", nil, 2000, 0)
}

// queryReferencesWhere runs the reference list query with SQL-side filtering
// (status/platform/source/starred/keyword pushed into WHERE) so narrow
// filters search the whole table instead of only the newest 2000 rows.
func (s *Server) queryReferencesWhere(where string, params []any, limit, offset int, orderBy ...string) ([]Reference, error) {
	if limit <= 0 {
		limit = 2000
	}
	if limit > 100000 {
		limit = 100000
	}
	if offset < 0 {
		offset = 0
	}
	order := "created_at DESC"
	if len(orderBy) > 0 && orderBy[0] != "" {
		order = orderBy[0]
	}
	query := `SELECT ` + referenceSelect + ` FROM references_items`
	if where != "" {
		query += ` WHERE ` + where
	}
	query += fmt.Sprintf(` ORDER BY %s LIMIT %d OFFSET %d`, order, limit, offset)
	rows, err := s.Store.DB.Query(query, params...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Reference{}
	for rows.Next() {
		r, err := scanReference(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func likeEscape(s string) string {
	replacer := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return replacer.Replace(s)
}

// keywordCondition builds the SQL condition for a free-text keyword search:
// FTS5 trigram MATCH for keywords of 3+ runes (substring-capable and indexed),
// LIKE fallback for very short keywords.
func keywordCondition(keyword string) (string, []any) {
	// Strip control chars (incl. NUL, which breaks FTS5 parsing) and cap
	// length so a hostile keyword degrades to a harmless short search.
	keyword = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, keyword)
	if runes := []rune(keyword); len(runes) > 200 {
		keyword = string(runes[:200])
	}
	if len([]rune(keyword)) >= 3 {
		match := `"` + strings.ReplaceAll(keyword, `"`, `""`) + `"`
		return `rowid IN (SELECT rowid FROM references_fts WHERE references_fts MATCH ?)`, []any{match}
	}
	pattern := "%" + likeEscape(keyword) + "%"
	return `(lower(title) LIKE ? ESCAPE '\' OR lower(author) LIKE ? ESCAPE '\' OR lower(content_text) LIKE ? ESCAPE '\')`,
		[]any{pattern, pattern, pattern}
}

type parsedRef struct {
	Source       string
	SourceItemID *string
	URL          *string
	Title        string
	Author       string
	PublishedAt  *string
	Views        *int64
	Likes        *int64
	Comments     *int64
	Shares       *int64
	Fans         *int64
	Collects     *int64
	ContentText  string
	Platform     string
	Category     string
	CoverURL     *string
	DurationSec  *int64
}

// upsertParsedRef inserts or updates by (source, source_item_id) when the
// source item id is present; returns true when a new row was inserted.
func (s *Server) upsertParsedRef(p parsedRef) (Reference, bool, error) {
	now := store.NowISO()
	if p.SourceItemID != nil && *p.SourceItemID != "" {
		var existingID string
		err := s.Store.DB.QueryRow(
			`SELECT id FROM references_items WHERE source = ? AND source_item_id = ?`,
			p.Source, *p.SourceItemID).Scan(&existingID)
		if err == nil {
			_, err = s.Store.DB.Exec(
				`UPDATE references_items SET url = ?, title = ?, author = ?, published_at = ?,
				 views = ?, likes = ?, comments = ?, shares = ?, fans = ?, collects = ?,
				 content_text = ?, platform = ?, category = ?, cover_url = ?, duration_sec = ?, updated_at = ?
				 WHERE id = ?`,
				p.URL, p.Title, p.Author, p.PublishedAt, p.Views, p.Likes, p.Comments, p.Shares,
				p.Fans, p.Collects, p.ContentText, p.Platform, p.Category, p.CoverURL, p.DurationSec, now, existingID)
			if err != nil {
				return Reference{}, false, err
			}
			ref, err := s.getReference(existingID)
			return ref, false, err
		}
	}
	id := newUUID()
	platform := p.Platform
	if platform == "" {
		platform = "web"
	}
	category := p.Category
	if category == "" {
		category = "待分类"
	}
	_, err := s.Store.DB.Exec(
		`INSERT INTO references_items (id, account_id, source, source_item_id, url, title, author,
		 published_at, observed_at, views, likes, comments, shares, fans, content_text, is_starred,
		 deconstruct_json, created_at, updated_at, platform, category, cover_url, duration_sec,
		 collects, status, comment_analysis_json, deep_breakdown_json)
		 VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, NULL)`,
		id, p.Source, p.SourceItemID, p.URL, p.Title, p.Author, p.PublishedAt, now,
		p.Views, p.Likes, p.Comments, p.Shares, p.Fans, p.ContentText, now, now,
		platform, category, p.CoverURL, p.DurationSec, p.Collects)
	if err != nil {
		return Reference{}, false, err
	}
	ref, err := s.getReference(id)
	return ref, true, err
}
