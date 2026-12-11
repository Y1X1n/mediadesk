package api

// 账号与人设（accounts 表）CRUD。
import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"mediadesk-go/internal/store"
)

// ---------- accounts ----------

func (s *Server) scanAccount(row interface{ Scan(dest ...any) error }) (Account, error) {
	var a Account
	var catchRaw, tabooRaw string
	err := row.Scan(&a.ID, &a.Slug, &a.Name, &a.Mode, &a.RoleDesc, &a.Audience, &a.ToneStyle,
		&catchRaw, &tabooRaw, &a.LearnedNotes, &a.CreatedAt, &a.UpdatedAt)
	if err != nil {
		return a, err
	}
	a.Catchphrases = parseJSONStringArray(catchRaw)
	a.TabooWords = parseJSONStringArray(tabooRaw)
	return a, nil
}

const accountColumns = `id, slug, name, mode, role_desc, audience, tone_style, catchphrases_json, taboo_words_json, learned_notes, created_at, updated_at`

func (s *Server) getAccount(id string) (Account, error) {
	return s.scanAccount(s.Store.DB.QueryRow(`SELECT `+accountColumns+` FROM accounts WHERE id = ?`, id))
}

func (s *Server) handleAccountsList(w http.ResponseWriter) {
	rows, err := s.Store.DB.Query(`SELECT ` + accountColumns + ` FROM accounts ORDER BY created_at, slug`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []Account{}
	for rows.Next() {
		a, err := s.scanAccount(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, a)
	}
	writeOK(w, out)
}

func (s *Server) uniqueSlug(base string) string {
	slug := base
	for i := 2; ; i += 1 {
		var count int
		_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM accounts WHERE slug = ?`, slug).Scan(&count)
		if count == 0 {
			return slug
		}
		slug = fmt.Sprintf("%s-%d", base, i)
	}
}

func (s *Server) handleAccountCreate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	name := strings.TrimSpace(strField(obj, "name"))
	if name == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "账号名称不能为空。")
		return
	}
	mode := strField(obj, "mode")
	if mode == "" {
		mode = "general"
	}
	now := store.NowISO()
	id := newUUID()
	_, err := s.Store.DB.Exec(
		`INSERT INTO accounts (id, slug, name, mode, role_desc, audience, tone_style, catchphrases_json, taboo_words_json, learned_notes, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, s.uniqueSlug(slugify(name)), name, mode,
		strField(obj, "roleDesc"), strField(obj, "audience"), strField(obj, "toneStyle"),
		marshalStringArray(strSliceField(obj, "catchphrases")),
		marshalStringArray(strSliceField(obj, "tabooWords")),
		strField(obj, "learnedNotes"), now, now)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	account, err := s.getAccount(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, account)
}

func (s *Server) handleAccountUpdate(w http.ResponseWriter, args []json.RawMessage) {
	id := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	patch := argObject(args, 1)
	if _, err := s.getAccount(id); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "账号不存在。")
		return
	}
	sets := []string{}
	params := []any{}
	for key, col := range map[string]string{
		"name": "name", "mode": "mode", "roleDesc": "role_desc", "audience": "audience",
		"toneStyle": "tone_style", "learnedNotes": "learned_notes",
	} {
		if v, ok := patch[key].(string); ok {
			sets = append(sets, col+" = ?")
			params = append(params, v)
		}
	}
	if v, ok := patch["catchphrases"]; ok {
		sets = append(sets, "catchphrases_json = ?")
		params = append(params, marshalStringArray(strSliceField(map[string]any{"catchphrases": v}, "catchphrases")))
	}
	if v, ok := patch["tabooWords"]; ok {
		sets = append(sets, "taboo_words_json = ?")
		params = append(params, marshalStringArray(strSliceField(map[string]any{"tabooWords": v}, "tabooWords")))
	}
	if len(sets) > 0 {
		sets = append(sets, "updated_at = ?")
		params = append(params, store.NowISO(), id)
		_, err := s.Store.DB.Exec(`UPDATE accounts SET `+strings.Join(sets, ", ")+` WHERE id = ?`, params...)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	account, err := s.getAccount(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, account)
}

func (s *Server) handleAccountDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM accounts WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}
