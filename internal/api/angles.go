package api

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"

	"mediadesk-go/internal/store"
)

// ---------- angles ----------

type Angle struct {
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
	return a, nil
}

const angleColumns = `id, reference_id, account_id, statement, audience, locator_text, limitations, notes, created_at`

func (s *Server) getAngle(id string) (Angle, error) {
	return scanAngle(s.Store.DB.QueryRow(`SELECT `+angleColumns+` FROM angles WHERE id = ?`, id))
}

func (s *Server) handleAnglesList(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	rows, err := s.Store.DB.Query(`SELECT ` + angleColumns + ` FROM angles ORDER BY created_at DESC`)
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
		if v := strField(filter, "referenceId"); v != "" && (a.ReferenceID == nil || *a.ReferenceID != v) {
			continue
		}
		if v := strField(filter, "accountId"); v != "" && (a.AccountID == nil || *a.AccountID != v) {
			continue
		}
		out = append(out, a)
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
	_, err := s.Store.DB.Exec(
		`INSERT INTO angles (id, reference_id, account_id, statement, audience, locator_text, limitations, notes, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, optStringPtr(obj, "referenceId"), optStringPtr(obj, "accountId"), statement,
		strField(obj, "audience"), strField(obj, "locatorText"), strField(obj, "limitations"),
		strField(obj, "notes"), now)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	angle, _ := s.getAngle(id)
	writeOK(w, angle)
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
	if _, err := s.getAngle(id); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "角度不存在。")
		return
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
		params = append(params, id)
		if _, err := s.Store.DB.Exec(`UPDATE angles SET `+strings.Join(sets, ", ")+` WHERE id = ?`, params...); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	angle, _ := s.getAngle(id)
	writeOK(w, angle)
}

func (s *Server) handleAnglesDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM angles WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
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
	angle, err := s.getAngle(angleID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "角度不存在。")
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
	writeOK(w, project)
}
