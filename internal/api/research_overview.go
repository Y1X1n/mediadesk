package api

import (
	"database/sql"
	"net/http"
)

// handleAnalyticsResearchOverview aggregates the content-research loop for the
// 研究总览 dashboard in one read-only call: creators, works, references,
// breakdown progress, jobs and data sources. Unknown metrics stay null.
func (s *Server) handleAnalyticsResearchOverview(w http.ResponseWriter) {
	r := s.Store.Reader()
	hidden := map[string]bool{}
	if h, err := s.hiddenCreators(); err == nil {
		hidden = h
	}

	creators, creatorWorks, channelWorks, refs, analyzed := 0, 0, 0, 0, 0
	jobsRunning, jobsFailed, jobsDone := 0, 0, 0

	rows, err := r.Query(`SELECT id FROM tracked_creators`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil && !hidden[id] {
			creators++
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if err := r.QueryRow(`SELECT COUNT(*) FROM creator_works`).Scan(&creatorWorks); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if err := r.QueryRow(`SELECT COUNT(*) FROM channel_works WHERE active = 1`).Scan(&channelWorks); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	analyzedCond := ` AND (TRIM(COALESCE(deconstruct_json,'')) NOT IN ('', 'null', '{}', '[]') OR TRIM(COALESCE(deep_breakdown_json,'')) NOT IN ('', 'null', '{}', '[]'))`
	refBase := ` FROM references_items WHERE status = 'active' AND ` + liveReferenceFilter
	if err := r.QueryRow(`SELECT COUNT(*)` + refBase).Scan(&refs); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if err := r.QueryRow(`SELECT COUNT(*)` + refBase + analyzedCond).Scan(&analyzed); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	pending := refs - analyzed
	if pending < 0 {
		pending = 0
	}

	jobRows, err := r.Query(`SELECT state, COUNT(*) FROM jobs GROUP BY state`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	for jobRows.Next() {
		var state string
		var n int
		if jobRows.Scan(&state, &n) != nil {
			continue
		}
		switch state {
		case "queued", "running":
			jobsRunning += n
		case "failed":
			jobsFailed += n
		case "done", "partial":
			jobsDone += n
		}
	}
	jobRows.Close()

	sourcesOut := []map[string]any{}
	sourcesReady := 0
	if s.Sources != nil {
		if list, err := s.Sources.List(); err == nil {
			for _, src := range list {
				if src.Health.OK {
					sourcesReady++
				}
				sourcesOut = append(sourcesOut, map[string]any{
					"id": src.ID, "platform": src.Platform, "provider": src.Provider,
					"authStatus": src.AuthStatus, "healthOk": src.Health.OK,
					"detail": src.Health.Detail, "checkedAt": src.Health.CheckedAt,
				})
			}
		}
	}

	out := map[string]any{
		"counts": map[string]any{
			"creators": creators, "creatorWorks": creatorWorks, "channelWorks": channelWorks,
			"references": refs, "analyzed": analyzed, "pending": pending,
			"jobsRunning": jobsRunning, "jobsFailed": jobsFailed, "jobsDone": jobsDone,
			"sourcesReady": sourcesReady, "sourcesTotal": len(sourcesOut),
		},
		"recentWorks":      s.researchRecentWorks(r),
		"keyCreators":      s.researchKeyCreators(r, hidden),
		"pendingMaterials": s.researchPendingMaterials(r),
		"topWorks":         s.researchTopWorks(r),
		"categories":       s.researchCategories(r),
		"recentJobs":       s.researchRecentJobs(r),
		"sources":          sourcesOut,
	}
	writeOK(w, out)
}

func (s *Server) researchRecentWorks(r interface {
	Query(string, ...any) (*sql.Rows, error)
}) []map[string]any {
	out := []map[string]any{}
	rows, err := r.Query(`SELECT w.id, w.title, w.creator_id, COALESCE(c.name,''), COALESCE(c.platform,''),
		w.views, w.likes, w.collects, w.published_at, w.collected_at, w.source_id, w.url
		FROM creator_works w LEFT JOIN tracked_creators c ON c.id = w.creator_id
		ORDER BY COALESCE(w.collected_at, w.created_at) DESC LIMIT 6`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id, title, creatorID, creatorName, platform string
		var pub, collected, sourceID, url sql.NullString
		var views, likes, collects sql.NullInt64
		if rows.Scan(&id, &title, &creatorID, &creatorName, &platform, &views, &likes, &collects,
			&pub, &collected, &sourceID, &url) != nil {
			continue
		}
		out = append(out, map[string]any{
			"id": id, "title": title, "creatorId": creatorID, "creatorName": creatorName,
			"platform": platform, "views": nullInt64(views), "likes": nullInt64(likes),
			"collects": nullInt64(collects), "publishedAt": nullString(pub),
			"collectedAt": nullString(collected), "sourceId": nullString(sourceID), "url": nullString(url),
		})
	}
	return out
}

func (s *Server) researchKeyCreators(r interface {
	Query(string, ...any) (*sql.Rows, error)
}, hidden map[string]bool) []map[string]any {
	out := []map[string]any{}
	rows, err := r.Query(`SELECT c.id, c.name, c.platform, COALESCE(c.category,''), c.starred,
		c.followers, c.total_likes,
		(SELECT COUNT(*) FROM creator_works w WHERE w.creator_id = c.id)
		FROM tracked_creators c
		ORDER BY c.starred DESC, (c.followers IS NULL) ASC, c.followers DESC`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() && len(out) < 5 {
		var id, name, platform, category string
		var starred int
		var followers, totalLikes sql.NullInt64
		var worksCount int
		if rows.Scan(&id, &name, &platform, &category, &starred, &followers, &totalLikes, &worksCount) != nil {
			continue
		}
		if hidden[id] {
			continue
		}
		out = append(out, map[string]any{
			"id": id, "name": name, "platform": platform, "category": category,
			"starred": starred != 0, "followers": nullInt64(followers),
			"totalLikes": nullInt64(totalLikes), "worksCount": worksCount,
		})
	}
	return out
}

func (s *Server) researchPendingMaterials(r interface {
	Query(string, ...any) (*sql.Rows, error)
}) []map[string]any {
	out := []map[string]any{}
	rows, err := r.Query(`SELECT id, title, source, platform, views, likes, collects, created_at
		FROM references_items
		WHERE status = 'active' AND ` + liveReferenceFilter + `
		AND TRIM(COALESCE(deconstruct_json,'')) IN ('', 'null', '{}', '[]')
		AND TRIM(COALESCE(deep_breakdown_json,'')) IN ('', 'null', '{}', '[]')
		ORDER BY created_at DESC LIMIT 5`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id, title, source, platform, createdAt string
		var views, likes, collects sql.NullInt64
		if rows.Scan(&id, &title, &source, &platform, &views, &likes, &collects, &createdAt) != nil {
			continue
		}
		out = append(out, map[string]any{
			"id": id, "title": title, "source": source, "platform": platform,
			"views": nullInt64(views), "likes": nullInt64(likes), "collects": nullInt64(collects),
			"createdAt": createdAt,
		})
	}
	return out
}

func (s *Server) researchTopWorks(r interface {
	Query(string, ...any) (*sql.Rows, error)
}) []map[string]any {
	out := []map[string]any{}
	rows, err := r.Query(`SELECT w.id, w.title, COALESCE(c.name,''), w.views, w.likes, w.collects
		FROM creator_works w LEFT JOIN tracked_creators c ON c.id = w.creator_id
		WHERE w.views IS NOT NULL ORDER BY w.views DESC LIMIT 5`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id, title, creatorName string
		var views, likes, collects sql.NullInt64
		if rows.Scan(&id, &title, &creatorName, &views, &likes, &collects) != nil {
			continue
		}
		out = append(out, map[string]any{
			"id": id, "title": title, "creatorName": creatorName,
			"views": nullInt64(views), "likes": nullInt64(likes), "collects": nullInt64(collects),
		})
	}
	return out
}

func (s *Server) researchCategories(r interface {
	Query(string, ...any) (*sql.Rows, error)
}) []map[string]any {
	out := []map[string]any{}
	rows, err := r.Query(`SELECT TRIM(category) AS name, COUNT(*) AS n FROM tracked_creators
		WHERE TRIM(COALESCE(category,'')) <> '' GROUP BY TRIM(category) ORDER BY n DESC, name LIMIT 6`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		var n int
		if rows.Scan(&name, &n) != nil {
			continue
		}
		out = append(out, map[string]any{"name": name, "count": n})
	}
	return out
}

func (s *Server) researchRecentJobs(r interface {
	Query(string, ...any) (*sql.Rows, error)
}) []map[string]any {
	out := []map[string]any{}
	rows, err := r.Query(`SELECT id, type, state, total, done, COALESCE(error_text,''), updated_at
		FROM jobs ORDER BY updated_at DESC LIMIT 4`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id, typ, state, errText, updatedAt string
		var total, done int
		if rows.Scan(&id, &typ, &state, &total, &done, &errText, &updatedAt) != nil {
			continue
		}
		out = append(out, map[string]any{
			"id": id, "type": typ, "state": state, "total": total, "done": done,
			"errorText": errText, "updatedAt": updatedAt,
		})
	}
	return out
}

func nullString(v sql.NullString) any {
	if v.Valid {
		return v.String
	}
	return nil
}
