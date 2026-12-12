package api

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"mediadesk-go/internal/store"
)

// ---------- angles ----------

type Angle struct {
	Revision    string  `json:"revision,omitempty"`
	ID          string  `json:"id"`
	ReferenceID *string `json:"referenceId"`
	AccountID   *string `json:"accountId"`
	Statement   string  `json:"statement"`
	Audience    string  `json:"audience"`
	LocatorText string  `json:"locatorText"`
	Limitations string  `json:"limitations"`
	Notes       string  `json:"notes"`
	CreatedAt   string  `json:"createdAt"`
}

func scanAngle(row interface{ Scan(dest ...any) error }) (Angle, error) {
	var a Angle
	var refID, accountID sql.NullString
	err := row.Scan(&a.ID, &refID, &accountID, &a.Statement, &a.Audience, &a.LocatorText, &a.Limitations, &a.Notes, &a.CreatedAt)
	if err != nil {
		return a, err
	}
	a.ReferenceID = scanNullableString(refID)
	a.AccountID = scanNullableString(accountID)
	// No schema change: edits to the claim or any context invalidate old previews.
	payload, err := json.Marshal(a)
	if err != nil {
		return Angle{}, err
	}
	a.Revision = fmt.Sprintf("%x", sha256.Sum256(payload))
	return a, nil
}

const angleColumns = `id, reference_id, account_id, statement, audience, locator_text, limitations, notes, created_at`

func (s *Server) getAngle(id string) (Angle, error) {
	return scanAngle(s.Store.DB.QueryRow(`SELECT `+angleColumns+` FROM angles WHERE id = ?`, id))
}

func (s *Server) handleAnglesList(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	ref, account := strField(filter, "referenceId"), strField(filter, "accountId")
	rows, err := s.Store.DB.Query(`SELECT `+angleColumns+` FROM angles
		WHERE (? = '' OR reference_id = ?) AND (? = '' OR account_id = ?)
		ORDER BY created_at DESC, rowid DESC`, ref, ref, account, account)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []Angle{}
	for rows.Next() {
		a, err := scanAngle(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, a)
	}
	if err = rows.Err(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, out)
}

func (s *Server) handleAnglesCreate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	statement := strings.TrimSpace(strField(obj, "statement"))
	if statement == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "角度陈述不能为空。")
		return
	}
	id := newUUID()
	now := store.NowISO()
	angle, err := scanAngle(s.Store.DB.QueryRow(
		`INSERT INTO angles (id, reference_id, account_id, statement, audience, locator_text, limitations, notes, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING `+angleColumns,
		id, optStringPtr(obj, "referenceId"), optStringPtr(obj, "accountId"), statement,
		strField(obj, "audience"), strField(obj, "locatorText"), strField(obj, "limitations"),
		strField(obj, "notes"), now))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, angle)
}

// Confirm a specific preview instead of mutating a newer angle. Bare calls from
// older clients still work. The write predicates below close the read/write gap.
func (s *Server) angleForAction(w http.ResponseWriter, id string, input map[string]any) (Angle, bool) {
	angle, err := s.getAngle(id)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "角度不存在，请重新载入。")
		return Angle{}, false
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return Angle{}, false
	}
	if rev, ok := input["expectedRevision"]; ok && rev != angle.Revision {
		s.writeErr(w, "ERR_CONFLICT", "角度已更改，请重新载入后核对。")
		return Angle{}, false
	}
	if ref, ok := input["expectedReferenceId"]; ok && (angle.ReferenceID == nil || *angle.ReferenceID != ref) {
		s.writeErr(w, "ERR_CONFLICT", "参考来源已更改，请重新选择。")
		return Angle{}, false
	}
	return angle, true
}

const sameAngle = `id = ? AND reference_id IS ? AND account_id IS ?
 AND statement = ? AND audience = ? AND locator_text = ? AND limitations = ? AND notes = ? AND created_at = ?`

func (a Angle) matchArgs() []any {
	return []any{a.ID, a.ReferenceID, a.AccountID, a.Statement, a.Audience, a.LocatorText, a.Limitations, a.Notes, a.CreatedAt}
}

func (s *Server) handleAnglesUpdate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	patch := obj
	if s := argString(args, 0); s != "" {
		id = s
		if p := argObject(args, 1); p != nil {
			patch = p
		}
	}
	angle, ok := s.angleForAction(w, id, patch)
	if !ok {
		return
	}
	if _, changing := patch["statement"]; changing {
		statement := strings.TrimSpace(strField(patch, "statement"))
		if statement == "" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "角度陈述不能为空。")
			return
		}
		patch["statement"] = statement
	}
	cols := map[string]string{
		"statement": "statement", "audience": "audience", "locatorText": "locator_text",
		"limitations": "limitations", "notes": "notes",
	}
	sets := []string{}
	params := []any{}
	for key, col := range cols {
		if v, ok := patch[key].(string); ok {
			sets = append(sets, col+" = ?")
			params = append(params, v)
		}
	}
	if len(sets) > 0 {
		params = append(params, angle.matchArgs()...)
		var err error
		angle, err = scanAngle(s.Store.DB.QueryRow(`UPDATE angles SET `+strings.Join(sets, ", ")+` WHERE `+sameAngle+` RETURNING `+angleColumns, params...))
		if errors.Is(err, sql.ErrNoRows) {
			s.writeErr(w, "ERR_CONFLICT", "角度已更改，请重新载入后核对。")
			return
		}
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	writeOK(w, angle)
}

func (s *Server) handleAnglesDelete(w http.ResponseWriter, args []json.RawMessage) {
	input := argObject(args, 0)
	id := strField(input, "id")
	if id == "" {
		id = argString(args, 0)
		input = argObject(args, 1)
	}
	angle, ok := s.angleForAction(w, id, input)
	if !ok {
		return
	}
	res, err := s.Store.DB.Exec(`DELETE FROM angles WHERE `+sameAngle, angle.matchArgs()...)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if affected, err := res.RowsAffected(); err != nil || affected != 1 {
		s.writeErr(w, "ERR_CONFLICT", "角度已更改，请重新载入后核对。")
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

func (s *Server) handleAnglesCreateProject(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	angleID := strField(obj, "angleId")
	if angleID == "" {
		angleID = argString(args, 0)
	}
	title := strings.TrimSpace(strField(obj, "title"))
	if title == "" {
		title = strings.TrimSpace(argString(args, 1))
	}
	preview := obj
	if len(args) > 2 {
		preview = argObject(args, 2)
	}
	angle, ok := s.angleForAction(w, angleID, preview)
	if !ok {
		return
	}
	_, include := preview["opening"]
	opening := strField(preview, "opening")
	if include && strings.TrimSpace(opening) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请填写主稿开头，或取消勾选。")
		return
	}
	if title == "" {
		title = angle.Statement
	}
	input := map[string]any{
		"title": title, "goal": angle.Statement, "sourceAngleId": angleID,
	}
	if angle.AccountID != nil {
		input["accountId"] = *angle.AccountID
	}
	if angle.ReferenceID != nil {
		input["sourceRefId"] = *angle.ReferenceID
	}
	project, err := s.createProjectInternal(input)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if !include {
		writeOK(w, project)
		return
	}
	// A committed project must always be returned, even if seeding fails. Never
	// overwrite a script edited in the interval between creation and this write.
	result, err := s.saveScriptInternal(project.ID, opening, "human", "角度起稿", true, nil, copyWriteGuard{source: ""})
	saved := err == nil && result["saved"] == true
	if row, readErr := s.getProject(project.ID); readErr == nil {
		project = s.withCharCount(row)
	}
	writeOK(w, struct {
		Project
		OpeningSaved bool `json:"openingSaved"`
	}{project, saved})
}
