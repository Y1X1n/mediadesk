package api

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"time"

	"mediadesk-go/internal/store"
)

// These local settings are only display/exclusion flags.  They deliberately do
// not modify the creator, imported rows, collection schedule, or saved reports.
const creatorHiddenKey = store.CreatorHiddenKey
const workHiddenKey = "benchmark.hidden.work."

func (s *Server) handleCreatorsSetHidden(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	workID := strField(obj, "workId")
	hidden, ok := obj["hidden"].(bool)
	if !ok || id == "" || (obj["workId"] != nil && workID == "") {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请指定博主和隐藏状态。")
		return
	}
	tx, err := s.Store.DB.Begin()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer tx.Rollback()
	var found int
	key := creatorHiddenKey + id
	if workID != "" {
		key = workHiddenKey + workID
		err = tx.QueryRow(`SELECT 1 FROM creator_works WHERE creator_id=? AND id=?`, id, workID).Scan(&found)
	} else {
		err = tx.QueryRow(`SELECT 1 FROM tracked_creators WHERE id=?`, id).Scan(&found)
	}
	if err == sql.ErrNoRows {
		s.writeErr(w, "ERR_NOT_FOUND", "博主或作品已不存在，请刷新后重试。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if hidden {
		_, err = tx.Exec(`INSERT OR IGNORE INTO settings(key,value_json,updated_at) VALUES (?,'true',?)`, key, store.NowISO())
	} else {
		_, err = tx.Exec(`DELETE FROM settings WHERE key=?`, key)
	}
	if err == nil {
		if !hidden && workID == "" {
			_, err = tx.Exec(`INSERT OR IGNORE INTO settings(key,value_json,updated_at)
				SELECT ?, 'true', ? FROM tracked_creators WHERE id=? AND `+store.CreatorNeedsSelection,
				store.CreatorSelectedKey+id, store.NowISO(), id)
		}
		if err == nil {
			err = tx.Commit()
		}
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"hidden": hidden})
}

func (s *Server) hiddenCreators() (map[string]bool, error) {
	rows, err := s.Store.DB.Query(`SELECT id FROM tracked_creators WHERE NOT (` + store.CreatorCanCollect + `)`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	hidden := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		hidden[id] = true
	}
	return hidden, rows.Err()
}

func visibleCreatorWorks(works []CreatorWork) []CreatorWork {
	out := make([]CreatorWork, 0, len(works))
	for _, work := range works {
		if !work.Hidden {
			out = append(out, work)
		}
	}
	return out
}

func creatorRecencyAndRatio(works []CreatorWork, now time.Time) (monthly *int, ratio *float64) {
	var likes, comments float64
	count := 0
	for _, work := range works {
		if work.Likes != nil && work.Comments != nil {
			likes += float64(*work.Likes)
			comments += float64(*work.Comments)
		}
		if t, ok := parseWorkPublished(work.PublishedAt); ok && !t.After(now) {
			monthly = &count
			if now.Sub(t) <= 30*24*time.Hour {
				count++
			}
		}
	}
	if likes > 0 {
		v := round2(comments / likes * 100)
		ratio = &v
	}
	return
}

func hiddenWorks(works []CreatorWork) []CreatorWork {
	var hidden []CreatorWork
	for _, work := range works {
		if work.Hidden {
			hidden = append(hidden, work)
		}
	}
	return hidden
}
