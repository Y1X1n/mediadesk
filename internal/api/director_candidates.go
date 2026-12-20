package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strings"
	"unicode/utf8"

	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/director"
	"mediadesk-go/internal/store"
)

type directorCandidate struct {
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	URL        string   `json:"url"`
	Platform   string   `json:"platform"`
	Author     string   `json:"author"`
	Text       string   `json:"text"`
	Tracked    bool     `json:"tracked"`
	Views      *int64   `json:"views,omitempty"`
	Baseline   *float64 `json:"baseline,omitempty"`
	Multiple   *float64 `json:"multiple,omitempty"`
	Samples    int      `json:"samples,omitempty"`
	MatchNote  string   `json:"matchNote,omitempty"`
	UsableText bool     `json:"usableText"`
}

func (s *Server) directorCandidates(keyword, platform string) ([]directorCandidate, error) {
	keyword = strings.ToLower(strings.TrimSpace(keyword))
	out := []directorCandidate{}
	match := func(row directorCandidate) bool {
		return row.Platform != "" && (platform == "" || row.Platform == platform) && strings.TrimSpace(row.Title) != ""
	}

	// Only opted-in accounts contribute. Baselines use known public dates, and
	// do not mix likes, views, authors, or platforms.
	const query = `WITH selected AS (
		SELECT id,platform,name FROM tracked_creators WHERE ` + store.CreatorCanCollect + `
		AND platform IN (` + store.EditorialPlatformsSQL + `)
		AND (? = '' OR platform = ?)
	), eligible AS (
		SELECT w.* FROM creator_works w JOIN selected s ON w.creator_id = s.id
		WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key = ? || w.id)
	), ranked AS (
		SELECT creator_id,views,row_number() OVER (PARTITION BY creator_id ORDER BY views) rn,
		count(*) OVER (PARTITION BY creator_id) n FROM eligible
		WHERE views >= 0 AND julianday(published_at) <= julianday('now','-7 days')
	), base AS (
		SELECT creator_id,avg(views) median,max(n) n FROM ranked WHERE rn IN ((n+1)/2,(n+2)/2)
		GROUP BY creator_id
	)
	SELECT w.id,w.title,w.url,s.name,s.platform,COALESCE(w.transcript,''),w.views,
		b.median,COALESCE(b.n,0),
		CASE WHEN b.n >= 5 AND b.median > 0 AND w.views >= 0 THEN w.views*1.0/b.median END AS multiple
	FROM eligible w JOIN selected s ON s.id=w.creator_id LEFT JOIN base b ON b.creator_id=s.id
	WHERE w.url IS NOT NULL AND (? = '' OR instr(lower(w.title || ' ' || s.name || ' ' || COALESCE(w.transcript,'')),?) > 0)
	ORDER BY multiple DESC, w.published_at DESC, w.id LIMIT 80`
	rows, err := s.Store.DB.Query(query, platform, platform, workHiddenKey, keyword, keyword)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var x directorCandidate
		var ownerPlatform string
		if err := rows.Scan(&x.ID, &x.Title, &x.URL, &x.Author, &ownerPlatform, &x.Text, &x.Views, &x.Baseline, &x.Samples, &x.Multiple); err != nil {
			rows.Close()
			return nil, err
		}
		x.Platform = corpus.PlatformOf(x.URL)
		x.Tracked = true
		x.ID = "work:" + x.ID
		if x.Platform == ownerPlatform && match(x) {
			out = append(out, x)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// A hand-saved link may be classified as 'web' by the old reference library.
	// Validate the actual hostname again before letting it into the SOP.
	conds := []string{liveReferenceFilter, "status='active'", "url IS NOT NULL",
		`(platform IN (` + store.EditorialPlatformsSQL + `) OR lower(url) LIKE '%douyin.com/%'
			OR lower(url) LIKE '%iesdouyin.com/%' OR lower(url) LIKE '%tiktok.com/%'
			OR lower(url) LIKE '%x.com/%' OR lower(url) LIKE '%twitter.com/%' OR lower(url) LIKE '%weixin.qq.com/%')`}
	params := []any{}
	if keyword != "" {
		cond, p := keywordCondition(keyword)
		conds = append(conds, cond)
		params = append(params, p...)
	}
	refs, err := s.queryReferencesWhere(strings.Join(conds, " AND "), params, 80, 0)
	if err != nil {
		return nil, err
	}
	for _, ref := range refs {
		if ref.URL == nil {
			continue
		}
		platform := corpus.PlatformOf(*ref.URL)
		x := directorCandidate{ID: "ref:" + ref.ID, Title: ref.Title, URL: *ref.URL, Platform: platform,
			Author: ref.Author, Text: ref.ContentText, Views: ref.Views}
		if match(x) {
			out = append(out, x)
		}
	}
	unique := make([]directorCandidate, 0, 20)
	seen := map[string]int{}
	for _, x := range out {
		key := corpus.Key(x.URL)
		if i, exists := seen[key]; exists {
			if !directorCaptionUsable(unique[i].Title, unique[i].Text) && directorCaptionUsable(x.Title, x.Text) {
				unique[i] = x
			}
			continue
		}
		seen[key] = len(unique)
		unique = append(unique, x)
	}
	// Multiples are displayed, but an all-platform list never ranks one
	// platform's observations against another's.
	if platform == "" {
		order := map[string]int{"douyin": 0, "channels": 1, "tiktok": 2, "x": 3}
		sort.SliceStable(unique, func(i, j int) bool { return order[unique[i].Platform] < order[unique[j].Platform] })
		// Round-robin groups so the first platform never pushes the others out.
		buckets := [4][]directorCandidate{}
		for _, x := range unique {
			n := order[x.Platform]
			buckets[n] = append(buckets[n], x)
		}
		unique = unique[:0]
		for i := 0; len(unique) < 20; i++ {
			added := false
			for _, b := range buckets {
				if i < len(b) && len(unique) < 20 {
					unique = append(unique, b[i])
					added = true
				}
			}
			if !added {
				break
			}
		}
	}
	if len(unique) > 20 {
		unique = unique[:20]
	}
	for i := range unique {
		unique[i].UsableText = directorCaptionUsable(unique[i].Title, unique[i].Text)
		if rs := []rune(unique[i].Text); len(rs) > 6000 {
			unique[i].Text = string(rs[:6000])
		}
	}
	return unique, nil
}

func (s *Server) handleDirectorCandidates(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	keyword, platform := strings.TrimSpace(strField(obj, "keyword")), strField(obj, "platform")
	if utf8.RuneCountInString(keyword) > 200 || platform != "" && !corpus.IsPlatform(platform) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "仅支持视频号、抖音、TikTok、X；关键词最多 200 字。")
		return
	}
	if project := strField(obj, "projectId"); project != "" {
		if len(project) > 150 {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "项目标识无效。")
			return
		}
		list, err := s.directorRecommendations(project, platform)
		if errors.Is(err, sql.ErrNoRows) {
			s.writeErr(w, "ERR_NOT_FOUND", "找不到项目。")
			return
		}
		if err != nil {
			s.writeErr(w, "ERR_DB", "读取候选失败，请稍后重试。")
			return
		}
		writeOK(w, list)
		return
	}
	list, err := s.directorCandidates(keyword, platform)
	if err != nil {
		s.writeErr(w, "ERR_DB", "读取候选失败，请稍后重试。")
		return
	}
	writeOK(w, list)
}
func (s *Server) directorRecommendations(projectID, platform string) ([]directorCandidate, error) {
	out := []directorCandidate{}
	pack, err := director.Rules()
	if err != nil {
		return out, err
	}
	board, err := readDirectorBoard(s.Store.DB, projectID)
	if err != nil {
		return out, err
	}
	in, err := s.readDirectorBoardInputs(s.Store.DB, projectID, board, pack)
	if err != nil {
		return out, err
	}
	terms := director.DiscoveryTerms(in.Intent)
	if len(terms) == 0 {
		return out, nil
	}
	excluded := map[string]bool{}
	for _, m := range in.materials {
		if m.URL != "" {
			excluded[corpus.Key(m.URL)] = true
		}
	}
	type hit struct {
		row   directorCandidate
		score int
	}
	byKey := map[string]hit{}
	for _, word := range terms {
		candidates, err := s.directorCandidates(word, platform)
		if err != nil {
			return out, err
		}
		for _, c := range candidates {
			key := corpus.Key(c.URL)
			if excluded[key] {
				continue
			}
			title, body := strings.ToLower(c.Title), strings.ToLower(c.Text)
			var matches []string
			score := 0
			for _, t := range terms {
				if strings.Contains(title, t) {
					score += 3
				} else if strings.Contains(body, t) {
					score++
				} else {
					continue
				}
				if len(matches) < 3 {
					matches = append(matches, t)
				}
			}
			if score == 0 {
				continue
			}
			if old, ok := byKey[key]; ok && (old.row.UsableText && !c.UsableText || old.row.UsableText == c.UsableText && old.score >= score) {
				continue
			}
			c.MatchNote = "目标词：" + strings.Join(matches, "、") + "，待看原文"
			c.Text = ""
			byKey[key] = hit{c, score}
		}
	}
	results := make([]hit, 0, len(byKey))
	for _, row := range byKey {
		results = append(results, row)
	}
	sort.Slice(results, func(i, j int) bool {
		if results[i].row.UsableText != results[j].row.UsableText {
			return results[i].row.UsableText
		}
		if results[i].score != results[j].score {
			return results[i].score > results[j].score
		}
		return results[i].row.ID < results[j].row.ID
	})
	for i, r := range results {
		if i >= 12 {
			break
		}
		out = append(out, r.row)
	}
	return out, nil
}
