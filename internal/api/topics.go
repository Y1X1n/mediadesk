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
		 FROM topic_collections c WHERE c.description <> '由明日之星数据导入自动创建'
		 OR EXISTS (SELECT 1 FROM topic_collection_items t JOIN references_items r ON r.id = t.reference_id
		            WHERE t.collection_id = c.id AND ` + liveReferenceFilter + `)
		 ORDER BY c.sort_order, c.created_at`)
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
	if err := rows.Err(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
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
	// Scope before ranking and LIMIT: a grouped or searched reference may be
	// older than the newest 2,000 rows. Keep the legacy filter contract above.
	params := []any{}
	obj := argObject(args, 0)
	if strField(obj, "collectionId") == "" && obj["referenceIds"] == nil {
		topicConds = append(topicConds, `(`+liveReferenceFilter+`
		  OR is_starred = 1 OR deep_breakdown_json IS NOT NULL OR deconstruct_json IS NOT NULL OR comment_analysis_json IS NOT NULL
		  OR EXISTS (SELECT 1 FROM topic_collection_items t JOIN topic_collections c ON t.collection_id = c.id
		             WHERE t.reference_id = references_items.id AND c.description <> '由明日之星数据导入自动创建'))`)
	}
	if group := strField(obj, "collectionId"); group != "" {
		topicConds = append(topicConds, `EXISTS (SELECT 1 FROM topic_collection_items i
            WHERE i.collection_id = ? AND i.reference_id = references_items.id)`)
		params = append(params, group)
	}
	if keyword := strings.TrimSpace(strField(obj, "keyword")); keyword != "" {
		topicConds = append(topicConds, `(instr(lower(title), lower(?)) > 0 OR instr(lower(author), lower(?)) > 0)`)
		params = append(params, keyword, keyword)
	}
	if raw, present := obj["referenceIds"]; present {
		ids, ok := raw.([]any)
		if !ok || len(ids) > 10 {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "恢复单次批次最多查询 10 条选题。")
			return
		}
		if len(ids) == 0 {
			writeOK(w, []topicItem{})
			return
		}
		marks := []string{}
		for _, value := range ids {
			id, ok := value.(string)
			if !ok || strings.TrimSpace(id) == "" {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "选题 ID 不能为空。")
				return
			}
			marks = append(marks, "?")
			params = append(params, id)
		}
		topicConds = append(topicConds, "id IN ("+strings.Join(marks, ",")+")")
	}
	// The page badges refer to deep reports, not the older deconstruct field.
	// Reject malformed legacy JSON just as parseJSONOrNull does on read.
	const comments = `(CASE WHEN json_valid(comment_analysis_json) THEN json_type(comment_analysis_json) <> 'null' ELSE 0 END)`
	const deep = `(CASE WHEN json_valid(deep_breakdown_json) THEN json_type(deep_breakdown_json) <> 'null' ELSE 0 END)`
	switch strField(obj, "analysis") {
	case "comments":
		topicConds = append(topicConds, comments, "NOT "+deep)
	case "breakdown":
		topicConds = append(topicConds, "NOT "+comments, deep)
	case "both":
		topicConds = append(topicConds, comments, deep)
	case "pending":
		topicConds = append(topicConds, "NOT "+comments, "NOT "+deep)
	}
	orderBy := ""
	if strField(obj, "sort") == "topicscore" {
		orderBy = referenceSortOrder("topicscore")
	}
	refs, err := s.queryReferencesWhere(strings.Join(topicConds, " AND "), params, 2000, 0, orderBy)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	collectionMap := map[string][]string{}
	crows, err := s.Store.DB.Query(`SELECT collection_id, reference_id FROM topic_collection_items`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer crows.Close()
	for crows.Next() {
		var cid, rid string
		if err := crows.Scan(&cid, &rid); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		collectionMap[rid] = append(collectionMap[rid], cid)
	}
	if err := crows.Err(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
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
	tx, err := s.Store.DB.Begin()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer tx.Rollback()
	var name string
	if err := tx.QueryRow(`SELECT name FROM topic_collections WHERE id=?`, collectionID).Scan(&name); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if name == "今日选题池" {
		if err := checkTodayReference(tx, refID); err != nil {
			s.writeTodayActionError(w, err)
			return
		}
	}
	_, err = tx.Exec(
		`INSERT OR IGNORE INTO topic_collection_items (collection_id, reference_id, added_at) VALUES (?, ?, ?)`,
		collectionID, refID, store.NowISO())
	if err == nil {
		err = tx.Commit()
	}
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
