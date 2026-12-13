package api

// 账号与人设（accounts 表）CRUD。
import (
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"slices"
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
	if err := rows.Err(); err != nil {
		s.writeErr(w, "ERR_DB", "账号列表读取不完整，请重新加载。")
		return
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

var personaRequestID = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$`)

func validatePersona(p map[string]any) string {
	if _, has := p["name"]; has {
		name := strings.TrimSpace(strField(p, "name"))
		if name == "" {
			return "账号名称不能为空。"
		}
		p["name"] = name
	}
	if _, has := p["mode"]; has {
		switch strField(p, "mode") {
		case "general", "store_ip", "creator", "matrix":
		default:
			return "请选择有效的账号模式。"
		}
	}
	for _, key := range []string{"catchphrases", "tabooWords"} {
		if v, has := p[key]; has {
			lines, ok := v.([]any)
			if !ok || len(lines) != len(strSliceField(p, key)) {
				return "口癖和违禁词须为逐条文本。"
			}
		}
	}
	return ""
}

func (s *Server) handleAccountCreate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	if message := validatePersona(obj); message != "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", message)
		return
	}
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
	// The same browser draft may retry if the reply was lost after commit.
	id := strField(obj, "clientRequestId")
	if id == "" {
		id = newUUID()
	} else if !personaRequestID.MatchString(id) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "无效的新建请求标识。")
		return
	}
	result, err := s.Store.DB.Exec(
		`INSERT INTO accounts (id, slug, name, mode, role_desc, audience, tone_style, catchphrases_json, taboo_words_json, learned_notes, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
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
	if count, _ := result.RowsAffected(); count == 0 && (account.Name != name || account.Mode != mode ||
		account.RoleDesc != strField(obj, "roleDesc") || account.Audience != strField(obj, "audience") ||
		account.ToneStyle != strField(obj, "toneStyle") || account.LearnedNotes != strField(obj, "learnedNotes") ||
		!slices.Equal(account.Catchphrases, strSliceField(obj, "catchphrases")) ||
		!slices.Equal(account.TabooWords, strSliceField(obj, "tabooWords"))) {
		s.writeErr(w, "ERR_CONFLICT", "此新建请求已有其他内容，请重新读取账号后核对。")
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
	if message := validatePersona(patch); message != "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", message)
		return
	}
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
		where := " WHERE id = ?"
		if version := strField(patch, "expectedUpdatedAt"); version != "" {
			where += " AND updated_at = ?"
			params = append(params, version)
		}
		result, err := s.Store.DB.Exec(`UPDATE accounts SET `+strings.Join(sets, ", ")+where, params...)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		if n, _ := result.RowsAffected(); n != 1 {
			s.writeErr(w, "ERR_CONFLICT", "人设在别处已更新，请重新读取后再编辑。")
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
	// Guard in the DELETE itself: links may have changed since confirmation.
	result, err := s.Store.DB.Exec(`DELETE FROM accounts WHERE id = ?
	AND NOT EXISTS (SELECT 1 FROM projects WHERE account_id = accounts.id)
	AND NOT EXISTS (SELECT 1 FROM channel_accounts WHERE account_id = accounts.id)
	AND NOT EXISTS (SELECT 1 FROM references_items WHERE account_id = accounts.id)
	AND NOT EXISTS (SELECT 1 FROM angles WHERE account_id = accounts.id)
	AND NOT EXISTS (SELECT 1 FROM card_decks WHERE account_id = accounts.id)
	AND NOT EXISTS (SELECT 1 FROM benchmark_comparisons WHERE account_id = accounts.id)`, id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if n, _ := result.RowsAffected(); n != 1 {
		if _, err := s.getAccount(id); err != nil {
			s.writeErr(w, "ERR_NOT_FOUND", "账号已不存在，请刷新列表。")
			return
		}
		s.writeErr(w, "ERR_ACCOUNT_IN_USE", "该账号仍关联项目、渠道或创作资料。请先核对并解除关联，未删除任何内容。")
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}
