package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"mediadesk-go/internal/store"
)

// A dashboard action carries the source identity, never a copy of a title supplied
// by the browser. A refresh, a second window and the news page share the same ref.
type todayLink struct {
	ReferenceID string `json:"referenceId"`
	InPool      bool   `json:"inPool"`
	Imported    bool   `json:"imported,omitempty"`
	Added       bool   `json:"added,omitempty"`
}

type todaySource struct {
	source, key, title, author, text, platform, category string
	url, published                                       *string
	views, likes                                         *int64
}

type todayReader interface {
	QueryRow(string, ...any) *sql.Row
}

func readTodaySource(q todayReader, kind, id string) (todaySource, error) {
	var p todaySource
	switch kind {
	case "hotspot":
		item, err := scanNewsItem(q.QueryRow(`SELECT `+newsItemColumns+` FROM news_items WHERE id=?`, id))
		if err != nil {
			return p, err
		}
		if strings.TrimSpace(item.URL) == "" {
			return p, sql.ErrNoRows
		}
		// Same identity as news.sendToTopic, even if the headline was later edited.
		p = todaySource{source: "news", key: item.URL, url: &item.URL, title: item.Title, author: item.SourceName,
			text: item.Summary, platform: "web", category: item.Category, published: &item.PublishedAt}
	case "work":
		p.source, p.key, p.category = "manual", "tracked-work:"+id, "博主新作"
		if err := q.QueryRow(`SELECT w.title, w.url, w.views, w.likes, w.published_at, coalesce(w.transcript,''), c.name, c.platform
            FROM creator_works w JOIN tracked_creators c ON c.id=w.creator_id WHERE w.id=?`, id).
			Scan(&p.title, &p.url, &p.views, &p.likes, &p.published, &p.text, &p.author, &p.platform); err != nil {
			return p, err
		}
	default:
		return p, sql.ErrNoRows
	}
	if strings.TrimSpace(p.text) == "" {
		p.text = p.title
	}
	return p, nil
}

func (p todaySource) find(q todayReader) (string, error) {
	var id string
	err := q.QueryRow(`SELECT id FROM references_items WHERE source=? AND source_item_id=?`, p.source, p.key).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) && p.url != nil && *p.url != "" {
		// Older dashboards used radar.importText with no external id. Reuse a
		// matching legacy import without rewriting annotations, transcripts or scores.
		err = q.QueryRow(`SELECT id FROM references_items WHERE source='manual' AND source_item_id IS NULL
            AND url=? AND title=? AND (content_text=? OR content_text=?) ORDER BY created_at ASC, id LIMIT 1`,
			*p.url, p.title, p.text, p.title).Scan(&id)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return id, err
}

func todayInPool(q todayReader, ref string) (bool, error) {
	var member bool
	err := q.QueryRow(`SELECT EXISTS(SELECT 1 FROM topic_collection_items i JOIN topic_collections c ON c.id=i.collection_id
        WHERE c.name='今日选题池' AND i.reference_id=?)`, ref).Scan(&member)
	return member, err
}

func todayLinks(q todayReader, news []NewsItem, refs []Reference, works []todayOutlierWork) (map[string]todayLink, error) {
	links := make(map[string]todayLink)
	add := func(kind, id string) error {
		ref := id
		if kind != "reference" {
			p, err := readTodaySource(q, kind, id)
			if err != nil {
				return err
			}
			if ref, err = p.find(q); err != nil {
				return err
			}
		}
		if ref != "" {
			member, err := todayInPool(q, ref)
			if err != nil {
				return err
			}
			links[kind+":"+id] = todayLink{ReferenceID: ref, InPool: member}
		}
		return nil
	}
	for _, item := range news {
		if err := add("hotspot", item.ID); err != nil {
			return nil, err
		}
	}
	for _, ref := range refs {
		if err := add("reference", ref.ID); err != nil {
			return nil, err
		}
	}
	for _, item := range works {
		if err := add("work", item.ID); err != nil {
			return nil, err
		}
	}
	return links, nil
}

func (s *Server) handleUseTodayPick(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	kind, id := strField(obj, "kind"), strField(obj, "id")
	pool, valid := obj["toPool"].(bool)
	if !valid || id == "" || (kind != "hotspot" && kind != "reference" && kind != "work") {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请指定候选条目和操作。")
		return
	}
	result, err := s.useTodayPick(kind, id, pool)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "候选已变更或移除，请刷新后重试。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", "未能保存选题，请刷新后重试。")
		return
	}
	writeOK(w, result)
}

// One transaction covers both creating the reference and adding it to the pool.
// Never update an existing reference: it may already have an edited breakdown.
func (s *Server) useTodayPick(kind, id string, pool bool) (todayLink, error) {
	var link todayLink
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return link, err
	}
	defer tx.Rollback()
	now := store.NowISO()
	if kind == "reference" {
		if err := tx.QueryRow("SELECT id FROM references_items WHERE id=?", id).Scan(&link.ReferenceID); err != nil {
			return link, err
		}
	} else {
		p, err := readTodaySource(tx, kind, id)
		if err != nil {
			return link, err
		}
		if link.ReferenceID, err = p.find(tx); err != nil {
			return link, err
		}
		if link.ReferenceID == "" {
			link.ReferenceID = newUUID()
			if _, err := tx.Exec(`INSERT INTO references_items (id,source,source_item_id,url,title,author,published_at,
                observed_at,views,likes,content_text,platform,category,created_at,updated_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, link.ReferenceID, p.source, p.key, p.url, p.title, p.author, p.published,
				now, p.views, p.likes, p.text, p.platform, p.category, now, now); err != nil {
				return link, err
			}
			link.Imported = true
		}
	}
	if pool {
		if _, err := tx.Exec(`INSERT INTO topic_collections(id,name,sort_order,created_at)
          VALUES (?,'今日选题池',(SELECT COALESCE(MAX(sort_order)+1,0) FROM topic_collections),?)
          ON CONFLICT(name) DO NOTHING`, newUUID(), now); err != nil {
			return link, err
		}
		res, err := tx.Exec(`INSERT INTO topic_collection_items (collection_id,reference_id,added_at)
          SELECT id,?,? FROM topic_collections WHERE name='今日选题池'
          ON CONFLICT(collection_id,reference_id) DO NOTHING`, link.ReferenceID, now)
		if err != nil {
			return link, err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return link, err
		}
		link.Added = n > 0
	}
	if link.InPool, err = todayInPool(tx, link.ReferenceID); err != nil {
		return link, err
	}
	if pool && !link.InPool {
		return link, sql.ErrNoRows
	}
	return link, tx.Commit()
}
