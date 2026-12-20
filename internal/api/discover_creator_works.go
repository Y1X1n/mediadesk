package api

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
)

// handleDiscoverCreatorWorks lists collected works across tracked creators so
// the 作品发现 page can show captured benchmark works directly (and hand them
// to the 选题拆解 flow without a detour through 达人库).
func (s *Server) handleDiscoverCreatorWorks(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	keyword := strings.TrimSpace(strField(obj, "keyword"))
	limit := 100
	if v, ok := obj["limit"].(float64); ok && v > 0 {
		limit = int(v)
	}
	if limit > 300 {
		limit = 300
	}
	q := `SELECT w.id, w.creator_id, COALESCE(c.name,''), COALESCE(c.platform,''), w.title,
		COALESCE(w.url,''), COALESCE(w.cover_url,''), COALESCE(w.published_at,''),
		w.views, w.likes, w.collects, w.comments,
		CASE WHEN TRIM(COALESCE(w.transcript,'')) <> '' THEN 1 ELSE 0 END
		FROM creator_works w JOIN tracked_creators c ON c.id = w.creator_id WHERE 1=1`
	var params []any
	if keyword != "" {
		q += ` AND (w.title LIKE ? OR c.name LIKE ?)`
		params = append(params, "%"+keyword+"%", "%"+keyword+"%")
	}
	q += ` ORDER BY COALESCE(w.published_at, w.collected_at, w.created_at) DESC LIMIT ?`
	params = append(params, limit)
	rows, err := s.Store.Reader().Query(q, params...)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, creatorID, creatorName, platform, title, url, cover, pub string
		var views, likes, collects, comments sql.NullInt64
		var hasTranscript int
		if err := rows.Scan(&id, &creatorID, &creatorName, &platform, &title, &url, &cover, &pub,
			&views, &likes, &collects, &comments, &hasTranscript); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, map[string]any{
			"id": id, "creatorId": creatorID, "creatorName": creatorName, "platform": platform,
			"title": title, "url": url, "coverUrl": cover, "publishedAt": pub,
			"views": nullInt64(views), "likes": nullInt64(likes), "collects": nullInt64(collects),
			"comments": nullInt64(comments), "hasTranscript": hasTranscript != 0,
		})
	}
	writeOK(w, out)
}
