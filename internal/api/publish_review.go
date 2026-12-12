package api

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"mediadesk-go/internal/store"
)

type reviewReader interface {
	QueryRow(string, ...any) *sql.Row
}

func reviewRecord(q reviewReader, id string) (PublishRecord, error) {
	return scanPublishRecord(q.QueryRow(
		`SELECT `+publishRecordSelect+` FROM publish_records pr JOIN projects p ON p.id = pr.project_id WHERE pr.id = ?`, id))
}

type reviewScope struct {
	record               PublishRecord
	owner, name, version string
}

// Snapshot the actual record and script; timestamp resolution alone is not
// sufficient for two edits in the same millisecond. Never hold a transaction
// during model inference or the user's confirmation.
func (s *Server) reviewScope(q reviewReader, id string) (reviewScope, error) {
	var scope reviewScope
	r, err := reviewRecord(q, id)
	if err != nil {
		return scope, err
	}
	scope.record = r
	var folder string
	err = q.QueryRow(`SELECT p.folder_rel_path, COALESCE(a.id,''), COALESCE(a.name,'')
		FROM projects p LEFT JOIN accounts a ON a.id = p.account_id WHERE p.id = ?`, r.ProjectID).
		Scan(&folder, &scope.owner, &scope.name)
	if err != nil {
		return scope, err
	}
	body, _, err := s.readScriptContent(folder)
	if err != nil {
		return scope, err
	}
	data, _ := json.Marshal([]string{r.ReviewVersion, scope.owner, scope.name, body})
	sum := sha256.Sum256(data)
	scope.version = hex.EncodeToString(sum[:])
	return scope, nil
}

func (s *Server) handleAppendReviewRules(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	expected, ok := obj["expectedNotes"].(string)
	rules := strSliceField(obj, "rules")
	if obj["confirmed"] != true || !ok || len(rules) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先核对并确认需要追加的复盘规律。")
		return
	}
	tx, err := s.Store.DB.Begin()
	if err != nil {
		s.writeErr(w, "ERR_DB", "暂时无法读取账号笔记，请重试。")
		return
	}
	defer tx.Rollback()
	scope, err := s.reviewScope(tx, strField(obj, "recordId"))
	if err != nil || scope.version != strField(obj, "contextVersion") || scope.record.ProjectID != strField(obj, "projectId") ||
		scope.owner == "" || scope.owner != strField(obj, "accountId") || scope.name != strField(obj, "accountName") {
		s.writeErr(w, "ERR_CONFLICT", "记录、稿件或关联账号已变化，请刷新数据后重新复盘。")
		return
	}
	var notes string
	if err := tx.QueryRow("SELECT learned_notes FROM accounts WHERE id = ?", scope.owner).Scan(&notes); err != nil {
		s.writeErr(w, "ERR_DB", "未能读取关联账号，请重试。")
		return
	}
	seen := map[string]bool{}
	for _, line := range strings.Split(notes, "\n") {
		seen[strings.TrimSpace(line)] = true
	}
	var additions []string
	for _, line := range strings.Split(strings.Join(rules, "\n"), "\n") {
		rule := strings.TrimSpace(line)
		if rule != "" && !seen[rule] {
			seen[rule] = true
			additions = append(additions, rule)
		}
	}
	if len(additions) == 0 {
		writeOK(w, map[string]any{"added": 0})
		return
	}
	if notes != expected {
		s.writeErr(w, "ERR_CONFLICT", "账号笔记刚刚更新，未覆盖原笔记。请重新核对后再写入。")
		return
	}
	suffix := strings.Join(additions, "\n")
	if notes != "" && !strings.HasSuffix(notes, "\n") {
		suffix = "\n" + suffix
	}
	result, err := tx.Exec("UPDATE accounts SET learned_notes = learned_notes || ?, updated_at = ? WHERE id = ? AND learned_notes = ?", suffix, store.NowISO(), scope.owner, notes)
	if err != nil {
		s.writeErr(w, "ERR_DB", "笔记未写入，请重试。")
		return
	}
	if count, err := result.RowsAffected(); err != nil || count != 1 {
		s.writeErr(w, "ERR_CONFLICT", "账号笔记已变更，请重新核对。")
		return
	}
	if err = tx.Commit(); err != nil {
		s.writeErr(w, "ERR_DB", fmt.Sprintf("未能确认笔记写入，请核对「%s」后重试。", scope.name))
		return
	}
	writeOK(w, map[string]any{"added": len(additions)})
}
