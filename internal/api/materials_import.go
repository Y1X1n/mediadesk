package api

// 明日之星（laowangba）本地数据导入：把 laowangba-learner 已抓取的
// JSONL 数据集导入 MediaDesk 的统一实体 references_items / news_items /
// tracked_creators + creator_works，并把子集数据集（开源/清单/AIGC/
// 知识/低粉）建成主题收藏（topic_collections）。
//
// 入口 RPC：
//   materials.importLaowangba  {dir: "<laowangba-learner>/data", parts?: ["materials","aihot","hotboards","creators"]}
//   materials.status           {}
//
// 设计说明见同目录 INTEGRATION.md。数据源文件布局：
//   <dir>/material-feed/<douyin|xiaohongshu|opensource|checklist|aigc|zhishi|lowfan>.jsonl
//   <dir>/aihot/aihot-<mode>-<window>.jsonl
//   <dir>/hot-boards.json
//   <dir>/creators.json

import (
	"bufio"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"mediadesk-go/internal/store"
)

// ---------- 明日之星条目形状（抓取端原样字段的子集） ----------

type lwNote struct {
	ID            string   `json:"id"`
	URL           string   `json:"url"`
	Title         string   `json:"title"`
	Author        string   `json:"author"`
	PublishedAt   string   `json:"publishedAt"`
	Views         *int64   `json:"views"`
	Likes         *int64   `json:"likes"`
	Comments      *int64   `json:"comments"`
	Shares        *int64   `json:"shares"`
	Fans          *int64   `json:"fans"`
	Collects      *int64   `json:"collects"`
	Cover         string   `json:"cover"`
	Description   string   `json:"description"`
	DescriptionZh string   `json:"descriptionZh"`
	Summary       string   `json:"summary"`
	Category      string   `json:"category"`
	Source        string   `json:"source"`
	DurationSec   *int64   `json:"durationSec"`
	Types         []string `json:"types"`
}

func strPtrOrNil(s string) *string {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil
	}
	return &s
}

// lwNoteToParsedRef 把一条明日之星素材映射为 MediaDesk 的统一参考条目。
// platformFallback 为数据集名（douyin/xiaohongshu/opensource/...），
// 当条目自身的 source 缺失时使用。
func lwNoteToParsedRef(n lwNote, platformFallback string) parsedRef {
	platform := n.Source
	if platform == "" {
		platform = platformFallback
	}
	category := n.Category
	if category == "" && len(n.Types) > 0 {
		category = n.Types[0]
	}
	content := n.DescriptionZh
	if content == "" {
		content = n.Summary
	}
	if content == "" {
		content = n.Description
	}
	return parsedRef{
		Source:       "laowangba",
		SourceItemID: strPtrOrNil(n.ID),
		URL:          strPtrOrNil(n.URL),
		Title:        n.Title,
		Author:       n.Author,
		PublishedAt:  strPtrOrNil(n.PublishedAt),
		Views:        n.Views,
		Likes:        n.Likes,
		Comments:     n.Comments,
		Shares:       n.Shares,
		Fans:         n.Fans,
		Collects:     n.Collects,
		ContentText:  content,
		Platform:     platform,
		Category:     category,
		CoverURL:     strPtrOrNil(n.Cover),
		DurationSec:  n.DurationSec,
	}
}

func lwReadJSONL(path string, fn func([]byte) error) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 1024*1024), 16*1024*1024)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		if err := fn([]byte(line)); err != nil {
			continue
		}
	}
	return sc.Err()
}

// ---------- RPC handler ----------

func (s *Server) handleMaterialsImportLaowangba(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	dir := strings.TrimSpace(strField(obj, "dir"))
	if dir == "" {
		s.writeErr(w, "ERR_VALIDATION", "dir 必填：laowangba-learner 的 data 目录（绝对路径）。")
		return
	}
	parts := map[string]bool{}
	if raw, ok := obj["parts"].([]any); ok {
		for _, v := range raw {
			if str, ok := v.(string); ok {
				parts[str] = true
			}
		}
	}
	if len(parts) == 0 {
		parts = map[string]bool{"materials": true, "aihot": true, "hotboards": true, "creators": true}
	}
	out := map[string]any{"dir": dir}
	if parts["materials"] {
		out["materials"] = s.lwImportMaterials(dir)
	}
	if parts["aihot"] {
		out["aihot"] = s.lwImportAihot(dir)
	}
	if parts["hotboards"] {
		out["hotboards"] = s.lwImportHotboards(dir)
	}
	if parts["creators"] {
		out["creators"] = s.lwImportCreators(dir)
	}
	writeOK(w, out)
}

func (s *Server) handleMaterialsStatus(w http.ResponseWriter, args []json.RawMessage) {
	out := map[string]any{}
	// references 按 platform 计数（source='laowangba'）
	byPlatform := map[string]int{}
	rows, err := s.Store.DB.Query(
		`SELECT platform, COUNT(*) FROM references_items WHERE source = 'laowangba' GROUP BY platform`)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var platform string
			var n int
			if rows.Scan(&platform, &n) == nil {
				byPlatform[platform] = n
			}
		}
	}
	out["referencesByPlatform"] = byPlatform
	// 收藏夹计数
	collections := map[string]int{}
	rows2, err2 := s.Store.DB.Query(
		`SELECT c.name, COUNT(i.reference_id) FROM topic_collections c
		 LEFT JOIN topic_collection_items i ON i.collection_id = c.id GROUP BY c.id`)
	if err2 == nil {
		defer rows2.Close()
		for rows2.Next() {
			var name string
			var n int
			if rows2.Scan(&name, &n) == nil {
				collections[name] = n
			}
		}
	}
	out["collections"] = collections
	var newsCount int
	_ = s.Store.DB.QueryRow(
		`SELECT COUNT(*) FROM news_items ni JOIN news_feeds nf ON nf.id = ni.feed_id
		 WHERE nf.url LIKE 'https://aihot.news/import/%'`).Scan(&newsCount)
	out["aihotNewsItems"] = newsCount
	var creatorCount int
	_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM tracked_creators`).Scan(&creatorCount)
	out["trackedCreators"] = creatorCount
	writeOK(w, out)
}

// ---------- materials（primary 全量 + 子集建收藏夹） ----------

var lwSubsetCollections = map[string]string{
	"opensource": "明日之星·开源精选",
	"checklist":  "明日之星·清单",
	"aigc":       "明日之星·AIGC",
	"zhishi":     "明日之星·知识",
	"lowfan":     "明日之星·低粉爆款",
}

func (s *Server) lwEnsureCollection(name string) (string, error) {
	var id string
	err := s.Store.DB.QueryRow(`SELECT id FROM topic_collections WHERE name = ?`, name).Scan(&id)
	if err == nil {
		return id, nil
	}
	id = newUUID()
	_, err = s.Store.DB.Exec(
		`INSERT INTO topic_collections (id, name, description, sort_order, created_at) VALUES (?, ?, ?, 0, ?)`,
		id, name, "由明日之星数据导入自动创建", store.NowISO())
	return id, err
}

func (s *Server) lwImportMaterials(dir string) map[string]any {
	stats := map[string]any{}
	importFile := func(dataset string, collectionName string) {
		path := filepath.Join(dir, "material-feed", dataset+".jsonl")
		inserted, updated, failed, assigned := 0, 0, 0, 0
		var collID string
		if collectionName != "" {
			id, err := s.lwEnsureCollection(collectionName)
			if err == nil {
				collID = id
			}
		}
		_ = lwReadJSONL(path, func(line []byte) error {
			var note lwNote
			if err := json.Unmarshal(line, &note); err != nil || strings.TrimSpace(note.Title) == "" {
				failed++
				return nil
			}
			ref, isNew, err := s.upsertParsedRef(lwNoteToParsedRef(note, dataset))
			if err != nil {
				failed++
				return nil
			}
			if isNew {
				inserted++
			} else {
				updated++
			}
			if collID != "" {
				res, err := s.Store.DB.Exec(
					`INSERT OR IGNORE INTO topic_collection_items (collection_id, reference_id, added_at) VALUES (?, ?, ?)`,
					collID, ref.ID, store.NowISO())
				if err == nil {
					if affected, _ := res.RowsAffected(); affected > 0 {
						assigned++
					}
				}
			}
			return nil
		})
		stats[dataset] = map[string]any{
			"inserted": inserted, "updated": updated, "failed": failed, "assigned": assigned,
		}
	}
	for _, ds := range []string{"douyin", "xiaohongshu"} {
		importFile(ds, "")
	}
	for ds, coll := range lwSubsetCollections {
		importFile(ds, coll)
	}
	return stats
}

// ---------- AI 热点 → news_feeds / news_items ----------

func (s *Server) lwEnsureNewsFeed(combo string) (string, error) {
	url := "https://aihot.news/import/" + combo
	var id string
	err := s.Store.DB.QueryRow(`SELECT id FROM news_feeds WHERE url = ?`, url).Scan(&id)
	if err == nil {
		return id, nil
	}
	id = newUUID()
	_, err = s.Store.DB.Exec(
		`INSERT INTO news_feeds (id, name, url, category, enabled, created_at) VALUES (?, ?, ?, 'AI资讯', 1, ?)`,
		id, "AIHot "+combo+"（明日之星导入）", url, store.NowISO())
	return id, err
}

func (s *Server) lwImportAihot(dir string) map[string]any {
	stats := map[string]any{}
	entries, _ := filepath.Glob(filepath.Join(dir, "aihot", "*.jsonl"))
	sort.Strings(entries)
	for _, path := range entries {
		combo := strings.TrimSuffix(filepath.Base(path), ".jsonl")
		feedID, ferr := s.lwEnsureNewsFeed(combo)
		if ferr != nil {
			stats[combo] = map[string]any{"error": ferr.Error()}
			continue
		}
		inserted, skipped := 0, 0
		now := store.NowISO()
		_ = lwReadJSONL(path, func(line []byte) error {
			var note lwNote
			if err := json.Unmarshal(line, &note); err != nil || strings.TrimSpace(note.Title) == "" || strings.TrimSpace(note.URL) == "" {
				skipped++
				return nil
			}
			summary := note.Summary
			if summary == "" {
				summary = note.DescriptionZh
			}
			if summary == "" {
				summary = note.Description
			}
			published := note.PublishedAt
			if published == "" {
				published = now
			}
			res, err := s.Store.DB.Exec(
				`INSERT OR IGNORE INTO news_items (id, feed_id, title, url, source_name, summary, category, published_at, fetched_at, is_bookmarked)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
				newUUID(), feedID, note.Title, note.URL, note.Author, summary, note.Category, published, now)
			if err != nil {
				skipped++
				return nil
			}
			if affected, _ := res.RowsAffected(); affected > 0 {
				inserted++
			} else {
				skipped++
			}
			return nil
		})
		stats[combo] = map[string]any{"inserted": inserted, "skipped": skipped}
	}
	return stats
}

// ---------- 热榜 → references（platform=榜单 id） ----------

func (s *Server) lwImportHotboards(dir string) map[string]any {
	stats := map[string]any{}
	b, err := os.ReadFile(filepath.Join(dir, "hot-boards.json"))
	if err != nil {
		stats["error"] = err.Error()
		return stats
	}
	var doc struct {
		Boards []struct {
			ID    string `json:"id"`
			Name  string `json:"name"`
			Items []struct {
				ID    string `json:"id"`
				Title string `json:"title"`
				URL   string `json:"url"`
				Hot   string `json:"hot"`
			} `json:"items"`
		} `json:"boards"`
	}
	if err := json.Unmarshal(b, &doc); err != nil {
		stats["error"] = err.Error()
		return stats
	}
	for _, board := range doc.Boards {
		inserted, updated := 0, 0
		for _, item := range board.Items {
			if strings.TrimSpace(item.Title) == "" {
				continue
			}
			note := lwNote{
				ID: item.ID, URL: item.URL, Title: item.Title,
				Category: board.Name, Description: item.Hot,
			}
			_, isNew, err := s.upsertParsedRef(lwNoteToParsedRef(note, board.ID))
			if err != nil {
				continue
			}
			if isNew {
				inserted++
			} else {
				updated++
			}
		}
		stats[board.ID] = map[string]any{"inserted": inserted, "updated": updated}
	}
	return stats
}

// ---------- 精选博主 + 作品 → tracked_creators / creator_works ----------

type lwCreator struct {
	ID         string   `json:"id"`
	Platform   string   `json:"platform"`
	UID        string   `json:"uid"`
	Name       string   `json:"name"`
	URL        string   `json:"url"`
	Avatar     string   `json:"avatar"`
	IPLocation string   `json:"ipLocation"`
	Bio        string   `json:"bio"`
	Tags       []string `json:"tags"`
	Types      []string `json:"types"`
	Followers  *int64   `json:"followers"`
	TotalLikes *int64   `json:"totalLikes"`
	TotalWorks *int64   `json:"totalWorks"`
}

type lwWork struct {
	WorkID      string `json:"workId"`
	CreatorID   string `json:"creatorId"`
	Title       string `json:"title"`
	URL         string `json:"url"`
	Cover       string `json:"cover"`
	PublishedAt string `json:"publishedAt"`
	DurationSec *int64 `json:"durationSec"`
	Views       *int64 `json:"views"`
	Likes       *int64 `json:"likes"`
	Collects    *int64 `json:"collects"`
	Shares      *int64 `json:"shares"`
	Comments    *int64 `json:"comments"`
}

func (s *Server) lwImportCreators(dir string) map[string]any {
	stats := map[string]any{}
	b, err := os.ReadFile(filepath.Join(dir, "creators.json"))
	if err != nil {
		stats["error"] = err.Error()
		return stats
	}
	var doc struct {
		Creators []lwCreator `json:"creators"`
		Works    []lwWork    `json:"works"`
	}
	if err := json.Unmarshal(b, &doc); err != nil {
		stats["error"] = err.Error()
		return stats
	}
	now := store.NowISO()
	creatorsIn, creatorsSkip := 0, 0
	for _, cr := range doc.Creators {
		if strings.TrimSpace(cr.ID) == "" || strings.TrimSpace(cr.Name) == "" {
			creatorsSkip++
			continue
		}
		var count int
		_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM tracked_creators WHERE id = ?`, cr.ID).Scan(&count)
		if count > 0 {
			creatorsSkip++
			continue
		}
		tags := append([]string{}, cr.Tags...)
		tags = append(tags, cr.Types...)
		tagsJSON, _ := json.Marshal(tags)
		_, err := s.Store.DB.Exec(
			`INSERT OR IGNORE INTO tracked_creators
			 (id, platform, uid, name, profile_url, avatar_url, ip_location, bio, tags_json,
			  followers, total_likes, total_works, last_synced_at, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			cr.ID, cr.Platform, strPtrOrNil(cr.UID), cr.Name, strPtrOrNil(cr.URL),
			strPtrOrNil(cr.Avatar), strPtrOrNil(cr.IPLocation), cr.Bio, string(tagsJSON),
			cr.Followers, cr.TotalLikes, cr.TotalWorks, nil, now, now)
		if err != nil {
			creatorsSkip++
			continue
		}
		creatorsIn++
	}
	worksIn, worksSkip := 0, 0
	for _, wk := range doc.Works {
		if strings.TrimSpace(wk.Title) == "" || strings.TrimSpace(wk.CreatorID) == "" {
			worksSkip++
			continue
		}
		var count int
		if wk.WorkID != "" {
			_ = s.Store.DB.QueryRow(
				`SELECT COUNT(*) FROM creator_works WHERE creator_id = ? AND platform_item_id = ?`,
				wk.CreatorID, wk.WorkID).Scan(&count)
		}
		if count > 0 {
			worksSkip++
			continue
		}
		// 外键：博主不存在则跳过（创作者表无此人）
		var creatorExists int
		_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM tracked_creators WHERE id = ?`, wk.CreatorID).Scan(&creatorExists)
		if creatorExists == 0 {
			worksSkip++
			continue
		}
		_, err := s.Store.DB.Exec(
			`INSERT INTO creator_works (id, creator_id, platform_item_id, title, url, cover_url, published_at, duration_sec, views, likes, collects, shares, comments, transcript, breakdown_json, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
			newUUID(), wk.CreatorID, strPtrOrNil(wk.WorkID), wk.Title, strPtrOrNil(wk.URL),
			strPtrOrNil(wk.Cover), strPtrOrNil(wk.PublishedAt), wk.DurationSec, wk.Views,
			wk.Likes, wk.Collects, wk.Shares, wk.Comments, now, now)
		if err != nil {
			worksSkip++
			continue
		}
		worksIn++
	}
	stats["creatorsInserted"] = creatorsIn
	stats["creatorsSkipped"] = creatorsSkip
	stats["worksInserted"] = worksIn
	stats["worksSkipped"] = worksSkip
	return stats
}
