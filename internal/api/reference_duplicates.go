package api

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"unicode"
)

// dupMinContentRunes skips short noisy bodies (e.g. "144", "13赞") that would
// otherwise collide across unrelated references.
const dupMinContentRunes = 10

func normalizeDupText(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	pendingSpace := false
	for _, r := range s {
		if unicode.IsSpace(r) {
			pendingSpace = true
			continue
		}
		if pendingSpace && b.Len() > 0 {
			b.WriteByte(' ')
		}
		pendingSpace = false
		b.WriteRune(r)
	}
	return b.String()
}

type dupRow struct {
	id, title, content string
}

type dupMark struct {
	Group  string
	Count  int
	Reason string
}

// referenceDuplicateMarks clusters rows that share a normalized title (>=2
// runes) or a normalized long content body (>=10 runes). It only marks groups;
// it never deletes, merges or rewrites the underlying records.
func referenceDuplicateMarks(rows []dupRow) map[string]dupMark {
	marks := map[string]dupMark{}
	n := len(rows)
	if n < 2 {
		return marks
	}
	parent := make([]int, n)
	for i := range parent {
		parent[i] = i
	}
	var find func(int) int
	find = func(x int) int {
		for parent[x] != x {
			parent[x] = parent[parent[x]]
			x = parent[x]
		}
		return x
	}
	union := func(a, b int) {
		ra, rb := find(a), find(b)
		if ra != rb {
			parent[rb] = ra
		}
	}

	titleFirst := map[string]int{}
	contentFirst := map[string]int{}
	titleHit := map[string]bool{}
	contentHit := map[string]bool{}
	titles := make([]string, n)
	contents := make([]string, n)
	for i, row := range rows {
		t := normalizeDupText(row.title)
		titles[i] = t
		if len([]rune(t)) >= 2 {
			if j, ok := titleFirst[t]; ok {
				union(i, j)
				titleHit[t] = true
			} else {
				titleFirst[t] = i
			}
		}
		ct := normalizeDupText(row.content)
		contents[i] = ct
		if len([]rune(ct)) >= dupMinContentRunes {
			if j, ok := contentFirst[ct]; ok {
				union(i, j)
				contentHit[ct] = true
			} else {
				contentFirst[ct] = i
			}
		}
	}

	members := map[int][]int{}
	for i := 0; i < n; i++ {
		root := find(i)
		members[root] = append(members[root], i)
	}
	titleFlag := map[int]bool{}
	contentFlag := map[int]bool{}
	for i := 0; i < n; i++ {
		root := find(i)
		if titleHit[titles[i]] {
			titleFlag[root] = true
		}
		if contentHit[contents[i]] {
			contentFlag[root] = true
		}
	}

	type cluster struct {
		root    int
		members []int
		minID   string
	}
	var clusters []cluster
	for root, list := range members {
		if len(list) < 2 {
			continue
		}
		minID := rows[list[0]].id
		for _, idx := range list {
			if rows[idx].id < minID {
				minID = rows[idx].id
			}
		}
		clusters = append(clusters, cluster{root: root, members: list, minID: minID})
	}
	sort.Slice(clusters, func(i, j int) bool {
		if len(clusters[i].members) != len(clusters[j].members) {
			return len(clusters[i].members) > len(clusters[j].members)
		}
		return clusters[i].minID < clusters[j].minID
	})
	for rank, c := range clusters {
		reason := "title"
		if titleFlag[c.root] && contentFlag[c.root] {
			reason = "both"
		} else if contentFlag[c.root] && !titleFlag[c.root] {
			reason = "content"
		}
		group := fmt.Sprintf("dup-%d", rank+1)
		for _, idx := range c.members {
			marks[rows[idx].id] = dupMark{Group: group, Count: len(c.members), Reason: reason}
		}
	}
	return marks
}

func dupScopeFilter(scope string) string {
	switch scope {
	case "archived":
		return "status = 'active' AND " + retiredReferenceFilter
	case "all":
		return "status = 'active'"
	default:
		return "status = 'active' AND " + liveReferenceFilter
	}
}

func (s *Server) referenceDuplicateIndex(scope string) (map[string]dupMark, error) {
	rows, err := s.Store.Reader().Query(
		`SELECT id, title, COALESCE(content_text,'') FROM references_items WHERE ` + dupScopeFilter(scope))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []dupRow
	for rows.Next() {
		var row dupRow
		if err := rows.Scan(&row.id, &row.title, &row.content); err != nil {
			return nil, err
		}
		list = append(list, row)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return referenceDuplicateMarks(list), nil
}

// attachDuplicateMarks annotates list rows with their suspicion group. Failures
// are ignored: missing marks must not break the list read.
func (s *Server) attachDuplicateMarks(rows []Reference, scope string) {
	if len(rows) == 0 {
		return
	}
	marks, err := s.referenceDuplicateIndex(scope)
	if err != nil {
		return
	}
	for i := range rows {
		if mark, ok := marks[rows[i].ID]; ok {
			rows[i].DuplicateGroup = mark.Group
			rows[i].DuplicateCount = mark.Count
			rows[i].DuplicateReason = mark.Reason
		}
	}
}

func (s *Server) handleDiscoverDuplicates(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	scope := strField(obj, "scope")
	if scope == "" {
		scope = "live"
	}
	if scope != "live" && scope != "archived" && scope != "all" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "scope 仅支持 live / archived / all。")
		return
	}
	rows, err := s.Store.Reader().Query(`SELECT id, title, COALESCE(url,''), COALESCE(author,''),
		COALESCE(platform,''), COALESCE(source,''), views, likes, collects, COALESCE(content_text,'')
		FROM references_items WHERE ` + dupScopeFilter(scope))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	var scan []dupRow
	items := map[string]map[string]any{}
	for rows.Next() {
		var id, title, url, author, platform, source, content string
		var views, likes, collects sql.NullInt64
		if err := rows.Scan(&id, &title, &url, &author, &platform, &source, &views, &likes, &collects, &content); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		scan = append(scan, dupRow{id: id, title: title, content: content})
		items[id] = map[string]any{
			"id": id, "title": title, "url": url, "author": author, "platform": platform,
			"source": source, "views": nullInt64(views), "likes": nullInt64(likes),
			"collects": nullInt64(collects),
		}
	}
	if err := rows.Err(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	marks := referenceDuplicateMarks(scan)
	groupIDs := map[string][]string{}
	for _, row := range scan {
		if mark, ok := marks[row.id]; ok {
			groupIDs[mark.Group] = append(groupIDs[mark.Group], row.id)
		}
	}
	names := make([]string, 0, len(groupIDs))
	for name := range groupIDs {
		names = append(names, name)
	}
	sort.Slice(names, func(i, j int) bool {
		if len(groupIDs[names[i]]) != len(groupIDs[names[j]]) {
			return len(groupIDs[names[i]]) > len(groupIDs[names[j]])
		}
		return names[i] < names[j]
	})
	groups := make([]map[string]any, 0, len(names))
	dupRowCount := 0
	for _, name := range names {
		ids := groupIDs[name]
		dupRowCount += len(ids)
		groupItems := make([]map[string]any, 0, len(ids))
		for _, id := range ids {
			if item, ok := items[id]; ok {
				groupItems = append(groupItems, item)
			}
		}
		groups = append(groups, map[string]any{
			"group":  name,
			"reason": marks[ids[0]].Reason,
			"count":  len(ids),
			"items":  groupItems,
		})
	}
	writeOK(w, map[string]any{
		"scope":             scope,
		"total":             len(scan),
		"duplicateGroups":   groups,
		"duplicateRowCount": dupRowCount,
		"rule":              "同归一化标题（去多余空白、小写）或同 ≥10 字正文；只标记疑似重复，不自动删除或合并。",
	})
}
