package workcomments

import (
	"database/sql"
	"errors"
	"net/url"
	"regexp"
	"strings"

	"mediadesk-go/internal/store"
)

var itemID = regexp.MustCompile(`^[0-9]{1,30}$`)

func VideoID(link string) string {
	u, err := url.Parse(strings.TrimSpace(link))
	if err != nil || u.User != nil || u.Scheme != "https" || (u.Host != "www.douyin.com" && u.Host != "douyin.com") {
		return ""
	}
	kind, id, ok := strings.Cut(strings.Trim(u.EscapedPath(), "/"), "/")
	if !ok || (kind != "video" && kind != "note") || !itemID.MatchString(id) {
		return ""
	}
	return id
}

const works = `WITH allowed AS (
 SELECT 'creator:'||a.id AS account,'creator:'||w.id AS work,
        w.id AS creator_work_id,NULL AS channel_work_id,w.platform_item_id AS item,
        w.title AS title,w.url AS url,a.name AS author
   FROM (SELECT id,name FROM tracked_creators WHERE platform='douyin' AND ` + store.CreatorCanCollect + `) a
   JOIN creator_works w ON w.creator_id=a.id
  WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key='benchmark.hidden.work.'||w.id)
 UNION ALL
 SELECT 'channel:'||a.id,'channel:'||w.id,NULL,w.id,w.platform_item_id,w.title,w.url,a.handle_name
   FROM channel_accounts a JOIN channel_works w ON w.channel_account_id=a.id
  WHERE a.platform='douyin' AND w.active=1
) `

// Query takes an account key and a UTC timestamp, in that order.
const Query = works + `,
 samples AS (
 SELECT c.id,c.body,c.published_at,c.collected_at,c.parent_id,c.likes,c.platform_item_id,
        w.title,w.url,w.author,
 (instr(c.body,'？')>0 OR instr(c.body,'?')>0 OR instr(c.body,'怎么')>0 OR instr(c.body,'求')>0
  OR instr(c.body,'哪里')>0 OR instr(c.body,'多少')>0 OR instr(c.body,'能不能')>0 OR instr(c.body,'吗')>0) AS asked
 FROM allowed w JOIN work_comments c ON c.platform_item_id=w.item
  AND (c.creator_work_id=w.creator_work_id OR c.channel_work_id=w.channel_work_id)
 WHERE w.account=? AND julianday(COALESCE(c.published_at,c.collected_at))>=julianday(?)
 )
SELECT 'comment:'||id,
 CASE WHEN parent_id IS NULL THEN '评论' ELSE '回复' END ||
 CASE WHEN published_at IS NULL THEN '（时间未知，按采集日展示）' ELSE '' END || ' · ' || title,
 body,'douyin',url,'作品作者 · '||author,COALESCE(published_at,collected_at),NULL,likes
FROM samples
ORDER BY ROW_NUMBER() OVER (
 PARTITION BY platform_item_id ORDER BY asked DESC,likes DESC,COALESCE(published_at,collected_at) DESC,id
),asked DESC,likes DESC,7 DESC,id LIMIT 120`

type target struct {
	creator, channel sql.NullString
}

type queryer interface {
	Query(string, ...any) (*sql.Rows, error)
}

func CheckLink(db *sql.DB, link string) error {
	item := VideoID(link)
	if item == "" {
		return errors.New("请使用单条抖音作品的完整链接")
	}
	_, err := resolve(db, "", item)
	return err
}

func resolve(tx queryer, work, item string) (target, error) {
	var t target
	rows, err := tx.Query(works+`SELECT creator_work_id,channel_work_id,COALESCE(url,'') FROM allowed WHERE item=? AND (work=? OR ?='') LIMIT 2`, item, work, work)
	if err != nil {
		return t, err
	}
	defer rows.Close()
	var link string
	if !rows.Next() {
		if err = rows.Err(); err != nil {
			return t, err
		}
		return t, errors.New("未在可采集的对标或自有账号中找到对应作品")
	}
	if err = rows.Scan(&t.creator, &t.channel, &link); err != nil {
		return t, err
	}
	if rows.Next() {
		return t, errors.New("多个账号有相同作品，请指定作品编号导入评论")
	}
	if err = rows.Err(); err != nil {
		return t, err
	}
	if VideoID(link) != item {
		return t, errors.New("作品链接与平台编号不符，未导入评论")
	}
	return t, nil
}
