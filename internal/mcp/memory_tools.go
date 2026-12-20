// Memory tools expose the durable local layer (creators/works/sources/jobs) to
// real AI consumers over MCP. They read/write the shared workspace database and
// always carry field provenance; unknown metrics stay null, never estimated.
package mcp

import (
	"database/sql"
	"encoding/json"
	"strings"

	"mediadesk-go/internal/store"
)

func memoryToolDefinitions() []map[string]any {
	str := map[string]any{"type": "string"}
	num := map[string]any{"type": "number"}
	boolean := map[string]any{"type": "boolean"}
	obj := map[string]any{"type": "object", "additionalProperties": true}
	arr := map[string]any{"type": "array", "items": map[string]any{}}
	return []map[string]any{
		{"name": "list_creators", "description": "列出已持久追踪的达人（可按关键词/分类/星标过滤），返回粉丝量等已知字段", "inputSchema": schema(map[string]any{"keyword": str, "category": str, "starredOnly": boolean, "limit": num})},
		{"name": "search_works", "description": "按关键词检索作品库（SQL 下推），返回指标与字段来源/缺失清单；未知指标为 null 不估算", "inputSchema": schema(map[string]any{"keyword": str, "creatorId": str, "scope": str, "limit": num})},
		{"name": "get_work", "description": "读取单条作品的完整持久记录：文案/transcript、拆解结果、指标与字段来源", "inputSchema": schema(map[string]any{"workId": str, "scope": str}, "workId")},
		{"name": "list_sources", "description": "列出数据源适配器及其能力与实时健康状态（不伪造可用性）", "inputSchema": schema(map[string]any{})},
		{"name": "create_job", "description": "创建持久任务（幂等键去重），返回任务与是否重复提交", "inputSchema": schema(map[string]any{"type": str, "sourceId": str, "idempotencyKey": str, "payload": obj, "items": arr}, "type")},
		{"name": "get_job", "description": "读取任务状态、检查点进度与逐条明细", "inputSchema": schema(map[string]any{"jobId": str}, "jobId")},
		{"name": "cancel_job", "description": "取消任务（保留检查点，可后续恢复）", "inputSchema": schema(map[string]any{"jobId": str}, "jobId")},
	}
}

func nullInt(v sql.NullInt64) any {
	if v.Valid {
		return v.Int64
	}
	return nil
}

func nullStr(v sql.NullString) any {
	if v.Valid {
		return v.String
	}
	return nil
}

func rawJSON(s string) any {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil
	}
	var v any
	if json.Unmarshal([]byte(s), &v) == nil {
		return v
	}
	return s
}

func (m *Manager) memoryListCreators(args map[string]any) (string, bool) {
	limit := 100
	if v, ok := args["limit"].(float64); ok && v > 0 && v <= 500 {
		limit = int(v)
	}
	q := `SELECT id, platform, COALESCE(uid,''), name, COALESCE(profile_url,''), bio,
		followers, total_likes, total_works, category, starred, COALESCE(last_synced_at,'')
		FROM tracked_creators WHERE 1=1`
	var params []any
	if kw := strings.TrimSpace(argStr(args, "keyword")); kw != "" {
		q += ` AND name LIKE ?`
		params = append(params, "%"+kw+"%")
	}
	if cat := strings.TrimSpace(argStr(args, "category")); cat != "" {
		q += ` AND category = ?`
		params = append(params, cat)
	}
	if v, ok := args["starredOnly"].(bool); ok && v {
		q += ` AND starred = 1`
	}
	q += ` ORDER BY starred DESC, updated_at DESC LIMIT ?`
	params = append(params, limit)
	rows, err := m.Store.Reader().Query(q, params...)
	if err != nil {
		return err.Error(), true
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var id, platform, uid, name, url, bio, category, synced string
		var followers, likes, works sql.NullInt64
		var starred int
		if rows.Scan(&id, &platform, &uid, &name, &url, &bio, &followers, &likes, &works, &category, &starred, &synced) != nil {
			continue
		}
		items = append(items, map[string]any{
			"id": id, "platform": platform, "uid": uid, "name": name, "profileUrl": url,
			"bio": bio, "followers": nullInt(followers), "totalLikes": nullInt(likes),
			"totalWorks": nullInt(works), "category": category, "starred": starred == 1, "lastSyncedAt": synced,
		})
	}
	return jsonText(items), false
}

func (m *Manager) memorySearchWorks(args map[string]any) (string, bool) {
	limit := 50
	if v, ok := args["limit"].(float64); ok && v > 0 && v <= 500 {
		limit = int(v)
	}
	scope := argStr(args, "scope")
	if scope == "" {
		scope = "creator"
	}
	kw := strings.TrimSpace(argStr(args, "keyword"))
	creatorID := strings.TrimSpace(argStr(args, "creatorId"))
	items := []map[string]any{}
	if scope == "creator" || scope == "all" {
		q := `SELECT id, creator_id, COALESCE(platform_item_id,''), title, COALESCE(url,''),
			COALESCE(published_at,''), views, likes, collects, shares, comments,
			source_id, field_provenance, missing_fields FROM creator_works WHERE 1=1`
		var params []any
		if kw != "" {
			q += ` AND title LIKE ?`
			params = append(params, "%"+kw+"%")
		}
		if creatorID != "" {
			q += ` AND creator_id = ?`
			params = append(params, creatorID)
		}
		q += ` ORDER BY published_at DESC LIMIT ?`
		params = append(params, limit)
		rows, err := m.Store.Reader().Query(q, params...)
		if err != nil {
			return err.Error(), true
		}
		for rows.Next() {
			var id, cid, ext, title, url, pub, src, prov, missing string
			var views, likes, collects, shares, comments sql.NullInt64
			if rows.Scan(&id, &cid, &ext, &title, &url, &pub, &views, &likes, &collects, &shares, &comments, &src, &prov, &missing) != nil {
				continue
			}
			items = append(items, map[string]any{
				"scope": "creator", "id": id, "creatorId": cid, "platformItemId": ext,
				"title": title, "url": url, "publishedAt": pub,
				"views": nullInt(views), "likes": nullInt(likes), "collects": nullInt(collects),
				"shares": nullInt(shares), "comments": nullInt(comments),
				"sourceId": src, "fieldProvenance": rawJSON(prov), "missingFields": rawJSON(missing),
			})
		}
		rows.Close()
	}
	if scope == "channel" || scope == "all" {
		q := `SELECT id, channel_account_id, COALESCE(platform_item_id,''), title, COALESCE(url,''),
			COALESCE(published_at,''), views, likes, collects, shares, comments,
			source_id, field_provenance, missing_fields FROM channel_works WHERE active=1`
		var params []any
		if kw != "" {
			q += ` AND title LIKE ?`
			params = append(params, "%"+kw+"%")
		}
		q += ` ORDER BY published_at DESC LIMIT ?`
		params = append(params, limit)
		rows, err := m.Store.Reader().Query(q, params...)
		if err != nil {
			return err.Error(), true
		}
		for rows.Next() {
			var id, cid, ext, title, url, pub, src, prov, missing string
			var views, likes, collects, shares, comments sql.NullInt64
			if rows.Scan(&id, &cid, &ext, &title, &url, &pub, &views, &likes, &collects, &shares, &comments, &src, &prov, &missing) != nil {
				continue
			}
			items = append(items, map[string]any{
				"scope": "channel", "id": id, "channelAccountId": cid, "platformItemId": ext,
				"title": title, "url": url, "publishedAt": pub,
				"views": nullInt(views), "likes": nullInt(likes), "collects": nullInt(collects),
				"shares": nullInt(shares), "comments": nullInt(comments),
				"sourceId": src, "fieldProvenance": rawJSON(prov), "missingFields": rawJSON(missing),
			})
		}
		rows.Close()
	}
	return jsonText(items), false
}

func (m *Manager) memoryGetWork(args map[string]any) (string, bool) {
	workID := argStr(args, "workId")
	if workID == "" {
		return "缺少 workId", true
	}
	scope := argStr(args, "scope")
	if scope == "" || scope == "creator" {
		var id, cid, ext, title, url, pub, src, prov, missing string
		var transcript, breakdown sql.NullString
		var views, likes, collects, shares, comments, duration sql.NullInt64
		err := m.Store.Reader().QueryRow(`SELECT id, creator_id, COALESCE(platform_item_id,''), title,
			COALESCE(url,''), COALESCE(published_at,''), views, likes, collects, shares, comments,
			duration_sec, transcript, breakdown_json, source_id, field_provenance, missing_fields
			FROM creator_works WHERE id=?`, workID).
			Scan(&id, &cid, &ext, &title, &url, &pub, &views, &likes, &collects, &shares, &comments,
				&duration, &transcript, &breakdown, &src, &prov, &missing)
		if err == nil {
			return jsonText(map[string]any{
				"scope": "creator", "id": id, "creatorId": cid, "platformItemId": ext, "title": title,
				"url": url, "publishedAt": pub, "durationSec": nullInt(duration),
				"views": nullInt(views), "likes": nullInt(likes), "collects": nullInt(collects),
				"shares": nullInt(shares), "comments": nullInt(comments),
				"transcript": nullStr(transcript), "breakdown": rawJSON(breakdown.String),
				"sourceId": src, "fieldProvenance": rawJSON(prov), "missingFields": rawJSON(missing),
			}), false
		}
		if scope == "creator" {
			return "作品不存在", true
		}
	}
	var id, cid, ext, title, url, pub, src, prov, missing, extra string
	var views, likes, collects, shares, comments sql.NullInt64
	err := m.Store.Reader().QueryRow(`SELECT id, channel_account_id, COALESCE(platform_item_id,''), title,
		COALESCE(url,''), COALESCE(published_at,''), views, likes, collects, shares, comments,
		extra_json, source_id, field_provenance, missing_fields FROM channel_works WHERE id=?`, workID).
		Scan(&id, &cid, &ext, &title, &url, &pub, &views, &likes, &collects, &shares, &comments,
			&extra, &src, &prov, &missing)
	if err != nil {
		return "作品不存在", true
	}
	return jsonText(map[string]any{
		"scope": "channel", "id": id, "channelAccountId": cid, "platformItemId": ext, "title": title,
		"url": url, "publishedAt": pub,
		"views": nullInt(views), "likes": nullInt(likes), "collects": nullInt(collects),
		"shares": nullInt(shares), "comments": nullInt(comments),
		"extra": rawJSON(extra), "sourceId": src, "fieldProvenance": rawJSON(prov), "missingFields": rawJSON(missing),
	}), false
}

func (m *Manager) memoryListSources() (string, bool) {
	rows, err := m.Store.Reader().Query(`SELECT id, platform, provider, capabilities_json, auth_status, health_json FROM sources ORDER BY id`)
	if err != nil {
		return err.Error(), true
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var id, platform, provider, capJSON, auth, healthJSON string
		if rows.Scan(&id, &platform, &provider, &capJSON, &auth, &healthJSON) != nil {
			continue
		}
		items = append(items, map[string]any{
			"id": id, "platform": platform, "provider": provider,
			"capabilities": rawJSON(capJSON), "authStatus": auth, "health": rawJSON(healthJSON),
		})
	}
	return jsonText(items), false
}

func (m *Manager) memoryCreateJob(args map[string]any) (string, bool) {
	typ := argStr(args, "type")
	if typ == "" {
		return "缺少任务类型 type", true
	}
	payload := args["payload"]
	if payload == nil {
		payload = map[string]any{}
	}
	payloadJSON, err := json.Marshal(payload)
	if err != nil {
		return "payload 序列化失败", true
	}
	items := []store.JobItem{}
	if raw, ok := args["items"].([]any); ok {
		for _, entry := range raw {
			mm, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			wid, _ := mm["workId"].(string)
			if wid == "" {
				continue
			}
			title, _ := mm["title"].(string)
			items = append(items, store.JobItem{WorkID: wid, Title: title})
		}
	}
	job, dup, err := m.Store.CreateJob(argStr(args, "sourceId"), typ, argStr(args, "idempotencyKey"), string(payloadJSON), len(items))
	if err != nil {
		return err.Error(), true
	}
	if !dup && len(items) > 0 {
		if err := m.Store.AddJobItems(job.ID, items); err != nil {
			return err.Error(), true
		}
	}
	return jsonText(map[string]any{"job": job, "duplicate": dup}), false
}

func (m *Manager) memoryGetJob(args map[string]any) (string, bool) {
	job, err := m.Store.GetJob(argStr(args, "jobId"))
	if err != nil {
		return "任务不存在", true
	}
	items, err := m.Store.ListJobItems(job.ID)
	if err != nil {
		return err.Error(), true
	}
	return jsonText(map[string]any{"job": job, "items": items}), false
}

func (m *Manager) memoryCancelJob(args map[string]any) (string, bool) {
	id := argStr(args, "jobId")
	if err := m.Store.CancelJob(id); err != nil {
		return err.Error(), true
	}
	return jsonText(map[string]any{"id": id, "state": store.JobCancelled}), false
}
