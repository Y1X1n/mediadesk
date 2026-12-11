package api

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"

	"mediadesk-go/internal/store"
)

// ---------- topics ----------

type TopicCollection struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	SortOrder   int    `json:"sortOrder"`
	ItemCount   int    `json:"itemCount"`
	CreatedAt   string `json:"createdAt"`
}

func (s *Server) handleTopicsCollections(w http.ResponseWriter) {
	rows, err := s.Store.DB.Query(
		`SELECT c.id, c.name, c.description, c.sort_order, c.created_at,
		 (SELECT COUNT(*) FROM topic_collection_items i WHERE i.collection_id = c.id) AS item_count
		 FROM topic_collections c ORDER BY c.sort_order, c.created_at`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []TopicCollection{}
	for rows.Next() {
		var c TopicCollection
		if err := rows.Scan(&c.ID, &c.Name, &c.Description, &c.SortOrder, &c.CreatedAt, &c.ItemCount); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, c)
	}
	writeOK(w, out)
}

func (s *Server) handleTopicsCreateCollection(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	name := strings.TrimSpace(strField(obj, "name"))
	if name == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "选题集名称不能为空。")
		return
	}
	var maxOrder sql.NullInt64
	_ = s.Store.DB.QueryRow(`SELECT MAX(sort_order) FROM topic_collections`).Scan(&maxOrder)
	order := 0
	if maxOrder.Valid {
		order = int(maxOrder.Int64) + 1
	}
	id := newUUID()
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`INSERT INTO topic_collections (id, name, description, sort_order, created_at) VALUES (?, ?, ?, ?, ?)`,
		id, name, strField(obj, "description"), order, now); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, TopicCollection{ID: id, Name: name, Description: strField(obj, "description"), SortOrder: order, ItemCount: 0, CreatedAt: now})
}

func (s *Server) handleTopicsDeleteCollection(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM topic_collections WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

type topicItem struct {
	Reference
	CollectionIDs []string `json:"collectionIds"`
}

func (s *Server) handleTopicsList(w http.ResponseWriter, args []json.RawMessage) {
	filterName := "all"
	if len(args) > 0 {
		var s string
		if json.Unmarshal(args[0], &s) == nil && s != "" {
			filterName = s
		} else if obj := argObject(args, 0); obj != nil {
			if v := strField(obj, "filter"); v != "" {
				filterName = v
			}
		}
	}
	topicConds := []string{}
	switch filterName {
	case "breakdown":
		topicConds = append(topicConds, "deconstruct_json IS NOT NULL")
	case "comments":
		topicConds = append(topicConds, "comment_analysis_json IS NOT NULL")
	case "both":
		topicConds = append(topicConds, "deconstruct_json IS NOT NULL", "comment_analysis_json IS NOT NULL")
	case "pending":
		topicConds = append(topicConds, "deconstruct_json IS NULL", "comment_analysis_json IS NULL")
	}
	orderBy := ""
	if obj := argObject(args, 0); obj != nil && strField(obj, "sort") == "topicscore" {
		orderBy = referenceSortOrder("topicscore")
	}
	refs, err := s.queryReferencesWhere(strings.Join(topicConds, " AND "), nil, 2000, 0, orderBy)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	collectionMap := map[string][]string{}
	crows, _ := s.Store.DB.Query(`SELECT collection_id, reference_id FROM topic_collection_items`)
	if crows != nil {
		for crows.Next() {
			var cid, rid string
			if crows.Scan(&cid, &rid) == nil {
				collectionMap[rid] = append(collectionMap[rid], cid)
			}
		}
		crows.Close()
	}
	out := []topicItem{}
	for _, r := range refs {
		hasComments := r.CommentAnalysis != nil
		hasBreakdown := r.Deconstruct != nil
		switch filterName {
		case "both":
			if !hasComments || !hasBreakdown {
				continue
			}
		case "comments":
			if !hasComments {
				continue
			}
		case "breakdown":
			if !hasBreakdown {
				continue
			}
		case "pending":
			if hasComments || hasBreakdown {
				continue
			}
		}
		ids := collectionMap[r.ID]
		if ids == nil {
			ids = []string{}
		}
		out = append(out, topicItem{Reference: r, CollectionIDs: ids})
	}
	writeOK(w, out)
}

func (s *Server) handleTopicsAssign(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	refID, collectionID := strField(obj, "referenceId"), strField(obj, "collectionId")
	if refID == "" {
		refID = argString(args, 0)
	}
	if collectionID == "" {
		collectionID = argString(args, 1)
	}
	if _, err := s.getReference(refID); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "参考条目不存在。")
		return
	}
	_, err := s.Store.DB.Exec(
		`INSERT OR IGNORE INTO topic_collection_items (collection_id, reference_id, added_at) VALUES (?, ?, ?)`,
		collectionID, refID, store.NowISO())
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"assigned": true})
}

func (s *Server) handleTopicsRemove(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	collectionID := strField(obj, "collectionId")
	if collectionID == "" {
		collectionID = argString(args, 1)
	}
	refID := strField(obj, "referenceId")
	if refID == "" {
		refID = argString(args, 0)
	}
	_, err := s.Store.DB.Exec(
		`DELETE FROM topic_collection_items WHERE collection_id = ? AND reference_id = ?`,
		collectionID, refID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"removed": true})
}
