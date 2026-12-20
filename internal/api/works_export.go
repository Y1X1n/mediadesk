package api

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"

	"mediadesk-go/internal/store"
)

// exportProvenanceHeader is the unified traceability header attached to durable
// data exports: where the data came from, when it was collected, the metric
// basis, and the analysis schema version. Unknown metrics stay null, never 0.
func (s *Server) exportProvenanceHeader(scope string, sampleSize int) map[string]any {
	return map[string]any{
		"schema":        "mediadesk.works.export",
		"schemaVersion": 1,
		"exportedAt":    store.NowISO(),
		"appVersion":    s.Version,
		"scope":         scope,
		"sampleSize":    sampleSize,
		"sampleScope":   "仅导出已采集落盘的作品；未采集历史不回填",
		"metricBasis":   "平台公开指标快照；缺失字段为 null，不做估算或补零",
		"provenance":    "逐行 fieldProvenance 标注字段来源，missingFields 列出缺失字段",
	}
}

func (s *Server) handleAnalyticsExportWorksJson(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	scope := strField(obj, "scope")
	if scope == "" {
		scope = "creator"
	}
	channelID := strField(obj, "channelId")
	creatorID := strField(obj, "creatorId")
	keyword := strings.TrimSpace(strField(obj, "keyword"))
	rows := []map[string]any{}
	if scope == "creator" || scope == "all" {
		q := `SELECT id, creator_id, COALESCE(platform_item_id,''), title, COALESCE(url,''),
			COALESCE(published_at,''), views, likes, collects, shares, comments, duration_sec,
			transcript, source_id, COALESCE(collected_at,''), field_provenance, missing_fields
			FROM creator_works WHERE 1=1`
		var params []any
		if creatorID != "" {
			q += ` AND creator_id = ?`
			params = append(params, creatorID)
		}
		if keyword != "" {
			q += ` AND title LIKE ?`
			params = append(params, "%"+keyword+"%")
		}
		q += ` ORDER BY published_at DESC LIMIT 100000`
		list, err := s.exportQueryWorks(q, params, "creator")
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		rows = append(rows, list...)
	}
	if scope == "channel" || scope == "all" {
		q := `SELECT id, channel_account_id, COALESCE(platform_item_id,''), title, COALESCE(url,''),
			COALESCE(published_at,''), views, likes, collects, shares, comments, NULL,
			NULL, source_id, collected_at, field_provenance, missing_fields
			FROM channel_works WHERE active=1`
		var params []any
		if channelID != "" {
			q += ` AND channel_account_id = ?`
			params = append(params, channelID)
		}
		if keyword != "" {
			q += ` AND title LIKE ?`
			params = append(params, "%"+keyword+"%")
		}
		q += ` ORDER BY published_at DESC LIMIT 100000`
		list, err := s.exportQueryWorks(q, params, "channel")
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		rows = append(rows, list...)
	}
	writeOK(w, map[string]any{
		"header": s.exportProvenanceHeader(scope, len(rows)),
		"works":  rows,
	})
}

func (s *Server) exportQueryWorks(q string, params []any, scope string) ([]map[string]any, error) {
	rows, err := s.Store.Reader().Query(q, params...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, owner, ext, title, url, pub, src, collected, prov, missing string
		var transcript sql.NullString
		var views, likes, collects, shares, comments, duration sql.NullInt64
		if err := rows.Scan(&id, &owner, &ext, &title, &url, &pub, &views, &likes, &collects,
			&shares, &comments, &duration, &transcript, &src, &collected, &prov, &missing); err != nil {
			return nil, err
		}
		row := map[string]any{
			"scope": scope, "id": id, "title": title, "url": url, "platformItemId": ext,
			"publishedAt": pub, "views": nullInt64(views), "likes": nullInt64(likes),
			"collects": nullInt64(collects), "shares": nullInt64(shares), "comments": nullInt64(comments),
			"durationSec": nullInt64(duration), "sourceId": src, "collectedAt": collected,
			"fieldProvenance": rawExportJSON(prov), "missingFields": rawExportJSON(missing),
		}
		if scope == "creator" {
			row["creatorId"] = owner
			if transcript.Valid {
				row["transcript"] = transcript.String
			} else {
				row["transcript"] = nil
			}
		} else {
			row["channelAccountId"] = owner
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func nullInt64(v sql.NullInt64) any {
	if v.Valid {
		return v.Int64
	}
	return nil
}

func rawExportJSON(s string) any {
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
