package api

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
	"unicode"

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
	// Topic score (SOP five-dimension model, see computeTopicDims).
	AccountID *string `json:"accountId"`
	// Duplicate suspicion markers (computed on list reads; never auto-deletes).
	DuplicateGroup  string   `json:"duplicateGroup,omitempty"`
	DuplicateCount  int      `json:"duplicateCount,omitempty"`
	DuplicateReason string   `json:"duplicateReason,omitempty"`
	TopicScore      *float64 `json:"topicScore"`
	TopicDemand     *float64 `json:"topicDemand"`
	TopicTimeliness *float64 `json:"topicTimeliness"`
	TopicSpread     *float64 `json:"topicSpread"`
	TopicMatch      *float64 `json:"topicMatch"`
	TopicCost       *float64 `json:"topicCost"`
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
	computeTopicDims(r)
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
	case "topicscore":
		return topicScoreOrder
	default:
		return "created_at DESC"
	}
}

const referenceSelect = `id, source, source_item_id, url, title, author, published_at, observed_at,
	views, likes, comments, shares, fans, content_text, is_starred, deconstruct_json,
	platform, category, cover_url, duration_sec, collects, status,
	comment_analysis_json, deep_breakdown_json, created_at, updated_at, account_id`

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
	case "csv", "json", "deepseek_search", "url_fetch", "manual", "news", "laowangba", "research":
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
	var deconstructRaw, commentRaw, deepRaw, accountRaw sql.NullString
	err := row.Scan(&r.ID, &r.Source, &sourceItemID, &url, &r.Title, &r.Author, &publishedAt,
		&r.ObservedAt, &views, &likes, &comments, &shares, &fans, &r.ContentText, &starred,
		&deconstructRaw, &r.Platform, &r.Category, &coverURL, &durationSec, &collects,
		&r.Status, &commentRaw, &deepRaw, &r.CreatedAt, &r.UpdatedAt, &accountRaw)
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
	r.AccountID = scanNullableString(accountRaw)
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
	ref, err := scanReference(s.Store.DB.QueryRow(
		`SELECT `+referenceSelect+` FROM references_items WHERE id = ?`, id))
	if err != nil {
		return ref, err
	}
	items := []Reference{ref}
	s.applyTopicMatch(items)
	return items[0], nil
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
	topicScoreSort := false
	if len(orderBy) > 0 && orderBy[0] != "" {
		order = orderBy[0]
	}
	if order == topicScoreOrder {
		topicScoreSort = true
		order = "created_at DESC"
	}
	query := `SELECT ` + referenceSelect + ` FROM references_items`
	if where != "" {
		query += ` WHERE ` + where
	}
	sqlLimit, sqlOffset := limit, offset
	if topicScoreSort {
		sqlLimit, sqlOffset = 100000, 0
	}
	query += fmt.Sprintf(` ORDER BY %s LIMIT %d OFFSET %d`, order, sqlLimit, sqlOffset)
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
	if err := rows.Err(); err != nil {
		return nil, err
	}
	s.applyTopicMatch(out)
	if topicScoreSort {
		sort.SliceStable(out, func(i, j int) bool {
			left, right := -1.0, -1.0
			if out[i].TopicScore != nil {
				left = *out[i].TopicScore
			}
			if out[j].TopicScore != nil {
				right = *out[j].TopicScore
			}
			return left > right
		})
		if offset > len(out) {
			return []Reference{}, nil
		}
		end := offset + limit
		if end > len(out) {
			end = len(out)
		}
		out = out[offset:end]
	}
	return out, nil
}

// Old bundled rows remain addressable by ID for saved reports.
const liveReferenceFilter = "source NOT IN ('laowangba', 'discover_sync')"
const retiredReferenceFilter = "source IN ('laowangba', 'discover_sync')"

func strPtrOrNil(value string) *string {
	if strings.TrimSpace(value) == "" {
		return nil
	}
	return &value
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
			s.Broadcast("director", struct{}{})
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

// topicScoreOrder is the sentinel ORDER BY that sorts in Go after the
// five-dimension topic score (incl. account match) has been computed.
const topicScoreOrder = "TOPIC_SCORE"

// computeTopicDims fills demand/timeliness/spread/cost from raw counters
// (match is filled later by applyTopicMatch, which needs the account row).
func computeTopicDims(r *Reference) {
	// Demand: comment volume (log-scaled).
	demand := 0.0
	if r.Comments != nil && *r.Comments > 0 {
		demand = math.Log10(float64(*r.Comments)+1) * 30
		if demand > 100 {
			demand = 100
		}
	}
	r.TopicDemand = &demand

	// Timeliness: age of the work (published, else observed).
	timeliness := 50.0
	basis := r.PublishedAt
	if basis == nil {
		basis = &r.ObservedAt
	}
	if t, ok := parseWorkPublished(basis); ok {
		ageDays := time.Since(t).Hours() / 24
		switch {
		case ageDays <= 2:
			timeliness = 100
		case ageDays <= 7:
			timeliness = 85
		case ageDays <= 14:
			timeliness = 70
		case ageDays <= 30:
			timeliness = 50
		case ageDays <= 90:
			timeliness = 30
		default:
			timeliness = 15
		}
	}
	r.TopicTimeliness = &timeliness

	// Spread: low-fan explosion first, engagement rate as fallback.
	spread := 20.0
	if r.LowFanScore != nil {
		switch {
		case *r.LowFanScore >= 50:
			spread = 100
		case *r.LowFanScore >= 20:
			spread = 85
		case *r.LowFanScore >= 10:
			spread = 70
		case *r.LowFanScore >= 5:
			spread = 55
		case *r.LowFanScore >= 2:
			spread = 40
		default:
			spread = 25
		}
	} else if r.EngageRate != nil {
		switch {
		case *r.EngageRate >= 0.1:
			spread = 70
		case *r.EngageRate >= 0.05:
			spread = 55
		case *r.EngageRate >= 0.02:
			spread = 40
		default:
			spread = 25
		}
	}
	r.TopicSpread = &spread

	// Cost (inverse production effort): shorter source = cheaper.
	cost := 30.0
	length := len([]rune(r.ContentText))
	switch {
	case length <= 400:
		cost = 95
	case length <= 1200:
		cost = 80
	case length <= 3000:
		cost = 60
	case length <= 6000:
		cost = 45
	}
	if r.DurationSec != nil && *r.DurationSec > 600 {
		cost -= 15
		if cost < 10 {
			cost = 10
		}
	}
	r.TopicCost = &cost
	finalizeTopicScore(r)
}

// finalizeTopicScore recomputes the weighted total over present dimensions.
func finalizeTopicScore(r *Reference) {
	type dim struct {
		v *float64
		w float64
	}
	weighted := 0.0
	weightSum := 0.0
	for _, d := range []dim{
		{r.TopicDemand, 0.25},
		{r.TopicTimeliness, 0.20},
		{r.TopicSpread, 0.25},
		{r.TopicMatch, 0.20},
		{r.TopicCost, 0.10},
	} {
		if d.v != nil {
			weighted += *d.v * d.w
			weightSum += d.w
		}
	}
	if weightSum == 0 {
		r.TopicScore = nil
		return
	}
	total := weighted / weightSum
	r.TopicScore = &total
}

// applyTopicMatch fills the account-match dimension for each reference that
// belongs to an account: keyword overlap between the account persona
// (name/role/audience/tone) and the reference title/author/body.
func (s *Server) applyTopicMatch(refs []Reference) {
	needed := map[string]bool{}
	for _, r := range refs {
		if r.AccountID != nil && *r.AccountID != "" {
			needed[*r.AccountID] = true
		}
	}
	keywordsByAccount := map[string][]string{}
	for id := range needed {
		account, err := s.getAccount(id)
		if err != nil {
			continue
		}
		keywordsByAccount[id] = personaKeywords(account)
	}
	for i := range refs {
		r := &refs[i]
		if r.AccountID == nil {
			continue
		}
		keywords := keywordsByAccount[*r.AccountID]
		if len(keywords) == 0 {
			continue
		}
		body := r.ContentText
		if runes := []rune(body); len(runes) > 2000 {
			body = string(runes[:2000])
		}
		haystack := strings.ToLower(r.Title + " " + r.Author + " " + body)
		hits := 0
		for _, kw := range keywords {
			if strings.Contains(haystack, kw) {
				hits++
			}
		}
		match := float64(hits) / float64(len(keywords)) * 100
		r.TopicMatch = &match
		finalizeTopicScore(r)
	}
}

func personaKeywords(a Account) []string {
	text := strings.Join([]string{a.Name, a.RoleDesc, a.Audience, a.ToneStyle,
		strings.Join(a.Catchphrases, " ")}, " ")
	seen := map[string]bool{}
	out := []string{}
	var cur []rune
	flush := func() {
		if len(cur) >= 2 {
			word := strings.ToLower(string(cur))
			if !seen[word] {
				seen[word] = true
				out = append(out, word)
			}
		}
		cur = cur[:0]
	}
	for _, ch := range text {
		if unicode.IsLetter(ch) || unicode.IsDigit(ch) {
			cur = append(cur, ch)
		} else {
			flush()
		}
	}
	flush()
	return out
}
