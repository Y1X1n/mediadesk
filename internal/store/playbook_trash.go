package store

import (
	"database/sql"
	"encoding/json"
	"strings"
)

type TrashItem struct {
	Kind      string  `json:"kind"`
	ID        string  `json:"id"`
	ProductID *string `json:"productId"`
	Title     string  `json:"title"`
	Subtitle  string  `json:"subtitle"`
	DeletedAt string  `json:"deletedAt"`
	ExpiresAt string  `json:"expiresAt"`
}

var trashTables = map[string]string{
	"script":    "playbook_scripts",
	"idea":      "playbook_ideas",
	"reference": "playbook_references",
	"account":   "playbook_accounts",
	"asset":     "playbook_assets",
	"corpus":    "playbook_corpus",
}

func ValidTrashKind(kind string) bool {
	_, ok := trashTables[kind]
	return ok
}

func TrashKindLabel(kind string) string {
	switch kind {
	case "script":
		return "分镜脚本"
	case "idea":
		return "创意选题"
	case "reference":
		return "参考片/拆片"
	case "account":
		return "对标账号"
	case "asset":
		return "素材"
	case "corpus":
		return "语料"
	}
	return kind
}

func ideaTrashCopy(raw string) (string, string) {
	var idea map[string]any
	if json.Unmarshal([]byte(raw), &idea) == nil {
		angle, _ := idea["angle"].(string)
		audience, _ := idea["audience"].(string)
		if strings.TrimSpace(angle) != "" || strings.TrimSpace(audience) != "" {
			return strings.TrimSpace(angle), strings.TrimSpace(audience)
		}
	}
	return "创意条目", ""
}

// ListTrash merges soft-deleted records across all six libraries in one query.
func (s *Store) ListTrash(productID string) ([]TrashItem, error) {
	rows, err := s.Reader().Query(`
SELECT 'script' AS kind, id, product_id, title, code || ' · ' || save_state, deleted_at, '' AS extra FROM playbook_scripts WHERE deleted_at IS NOT NULL AND (? = '' OR product_id = ?)
UNION ALL
SELECT 'idea', id, product_id, code, '', deleted_at, idea_json FROM playbook_ideas WHERE deleted_at IS NOT NULL AND (? = '' OR product_id = ?)
UNION ALL
SELECT 'reference', id, product_id, title, tier, deleted_at, '' FROM playbook_references WHERE deleted_at IS NOT NULL AND (? = '' OR product_id = ?)
UNION ALL
SELECT 'account', id, product_id, display_name, platform || ' · ' || pool_group, deleted_at, '' FROM playbook_accounts WHERE deleted_at IS NOT NULL AND (? = '' OR product_id = ?)
UNION ALL
SELECT 'asset', id, product_id, title, kind || ' · ' || rel_path, deleted_at, '' FROM playbook_assets WHERE deleted_at IS NOT NULL AND (? = '' OR product_id = ?)
UNION ALL
SELECT 'corpus', id, product_id, title, category, deleted_at, '' FROM playbook_corpus WHERE deleted_at IS NOT NULL AND (? = '' OR product_id = ?)
ORDER BY deleted_at DESC`,
		productID, productID, productID, productID, productID, productID,
		productID, productID, productID, productID, productID, productID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TrashItem{}
	for rows.Next() {
		var item TrashItem
		var pid sql.NullString
		var extra string
		if err := rows.Scan(&item.Kind, &item.ID, &pid, &item.Title, &item.Subtitle, &item.DeletedAt, &extra); err != nil {
			return nil, err
		}
		if pid.Valid {
			v := pid.String
			item.ProductID = &v
		}
		if item.Kind == "idea" {
			if angle, audience := ideaTrashCopy(extra); angle != "" {
				item.Title = item.Title + " · " + angle
				item.Subtitle = audience
			}
		}
		item.ExpiresAt = TrashExpiry(item.DeletedAt)
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Store) RestoreTrash(kind, id string) error {
	table, ok := trashTables[kind]
	if !ok {
		return sql.ErrNoRows
	}
	res, err := s.DB.Exec(`UPDATE `+table+` SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) PurgeTrash(kind, id string) error {
	table, ok := trashTables[kind]
	if !ok {
		return sql.ErrNoRows
	}
	res, err := s.DB.Exec(`DELETE FROM `+table+` WHERE id = ? AND deleted_at IS NOT NULL`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ClearUnsavedDraftScripts soft-deletes every draft script of a product.
func (s *Store) ClearUnsavedDraftScripts(productID, now string) (int, error) {
	res, err := s.DB.Exec(`UPDATE playbook_scripts SET deleted_at = ?, updated_at = ?
		WHERE deleted_at IS NULL AND (save_state = 'draft' OR save_state = '') AND (? = '' OR product_id = ?)`, now, now, productID, productID)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

// PurgeExpiredTrash physically removes trash rows deleted before cutoffISO.
func (s *Store) PurgeExpiredTrash(cutoffISO string) (int, error) {
	total := 0
	for _, table := range trashTables {
		res, err := s.DB.Exec(`DELETE FROM `+table+` WHERE deleted_at IS NOT NULL AND deleted_at < ?`, cutoffISO)
		if err != nil {
			return total, err
		}
		n, _ := res.RowsAffected()
		total += int(n)
	}
	return total, nil
}
