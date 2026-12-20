package workcomments

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"
	"unicode/utf8"
)

const maxFileBytes = 16 << 20

type export struct {
	Item     json.Number  `json:"aweme_id"`
	Count    *int         `json:"count"`
	Complete *bool        `json:"complete"`
	Comments []rawComment `json:"comments"`
}
type rawComment struct {
	Item    json.Number  `json:"aweme_id"`
	ID      json.Number  `json:"cid"`
	OtherID json.Number  `json:"comment_id"`
	Text    string       `json:"text"`
	Likes   *int64       `json:"digg_count"`
	ReplyID json.Number  `json:"reply_id"`
	Replies []rawComment `json:"reply_comment"`
	More    []rawComment `json:"_replies"`
	Created json.Number  `json:"create_time"`
}
type comment struct {
	id, body, published, parent string
	likes                       *int64
}
type batch struct {
	item      string
	collected string
	partial   bool
	comments  []comment
	skipped   int
}

func utc(t time.Time) string { return t.UTC().Format(time.RFC3339) }

func read(path string) (batch, error) {
	var b batch
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() || st.Size() > maxFileBytes {
		return b, errors.New("请选择不超过 16 MiB 的普通评论 JSON 文件")
	}
	f, err := os.Open(path)
	if err != nil {
		return b, err
	}
	defer f.Close()
	check, err := f.Stat()
	if err != nil || !os.SameFile(st, check) {
		return b, errors.New("评论文件已变动，请重新选择")
	}
	data, err := io.ReadAll(io.LimitReader(f, maxFileBytes+1))
	if err != nil {
		return b, err
	}
	var src export
	if len(data) > maxFileBytes || !utf8.Valid(data) || json.Unmarshal(data, &src) != nil || !itemID.MatchString(src.Item.String()) || src.Comments == nil || src.Count != nil && *src.Count != len(src.Comments) {
		return b, errors.New("评论导出格式无效或条数不符，请使用 douyin-dl 的 *_comments.json")
	}
	b.item = src.Item.String()
	b.partial = src.Complete == nil || !*src.Complete
	now := time.Now().UTC()
	if st.ModTime().After(now.Add(time.Minute)) {
		return b, errors.New("评论文件时间异常")
	}
	b.collected = utc(st.ModTime())
	seen := map[string]comment{}
	for i, root := range src.Comments {
		for _, v := range append(append([]rawComment{root}, root.Replies...), root.More...) {

			if v.Item != "" && v.Item != src.Item {
				return batch{}, fmt.Errorf("第 %d 条评论不属于该作品", i+1)
			}
			if strings.TrimSpace(v.Text) == "" {
				b.skipped++
				continue
			}
			if v.ID == "" {
				v.ID = v.OtherID
			}
			if !itemID.MatchString(v.ID.String()) || len(v.Text) > 32768 || strings.ContainsRune(v.Text, 0) {
				return batch{}, fmt.Errorf("第 %d 条评论缺少有效 ID 或正文异常", i+1)
			}
			x := comment{id: v.ID.String(), body: v.Text, likes: v.Likes}
			if x.likes != nil && *x.likes < 0 {
				x.likes = nil
			}
			rootID := root.ID
			if rootID == "" {
				rootID = root.OtherID
			}
			if v.ID != rootID {
				x.parent = rootID.String()
			}
			if v.ReplyID != "" && v.ReplyID != "0" {
				x.parent = v.ReplyID.String()
			}
			if x.parent != "" && !itemID.MatchString(x.parent) {
				return batch{}, fmt.Errorf("第 %d 条回复关联异常", i+1)
			}
			if v.Created != "" && v.Created != "0" {
				stamp, err := v.Created.Int64()
				if err != nil || stamp < 0 {
					return batch{}, fmt.Errorf("第 %d 条评论发布时间无效", i+1)
				}
				t := time.Unix(stamp, 0)
				if stamp >= 1e12 {
					t = time.UnixMilli(stamp)
				}
				if t.After(now.Add(time.Minute)) {
					return batch{}, fmt.Errorf("第 %d 条评论时间在未来", i+1)
				}
				x.published = utc(t)
			}
			if prev, ok := seen[x.id]; ok {
				if prev.body != x.body || prev.published != x.published || prev.parent != x.parent {
					return batch{}, fmt.Errorf("第 %d 条与同 ID 评论不一致", i+1)
				}
				b.skipped++
				continue
			}
			seen[x.id] = x
			b.comments = append(b.comments, x)
		}
	}
	return b, nil
}
