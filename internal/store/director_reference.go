package store

import "database/sql"

// ImportDirectorReference reuses the canonical identity without replacing tags,
// metrics, associations, or the existing text when only a link is supplied.
// A non-active match stays unchanged and returns sql.ErrNoRows.
func ImportDirectorReference(tx *sql.Tx, id, key, platform, link, title, text string) (string, error) {
	time := NowISO()
	err := tx.QueryRow(`
        INSERT INTO references_items(id,source,source_item_id,url,title,content_text,observed_at,created_at,updated_at,platform)
        VALUES(?,'manual',?,?,?,?,?,?,?,?)
        ON CONFLICT(source,source_item_id) WHERE source_item_id IS NOT NULL DO UPDATE SET
            content_text=CASE WHEN excluded.content_text<>'' THEN excluded.content_text ELSE references_items.content_text END,
            updated_at=CASE WHEN excluded.content_text<>'' AND excluded.content_text<>references_items.content_text
                THEN excluded.updated_at ELSE references_items.updated_at END
        WHERE references_items.status = 'active'
        RETURNING id`, id, key, link, title, text, time, time, time, platform).Scan(&id)
	return id, err
}
