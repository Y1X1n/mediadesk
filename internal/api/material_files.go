package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"mediadesk-go/internal/store"
)

// File-only import. Preserve the original row for correction; a partial success
// must never require submitting successful rows a second time.
type materialRow struct {
	line    int
	fields  map[string]string
	csv     []string
	json    json.RawMessage
	problem string
}

func (m materialRow) get(keys ...string) string {
	for _, name := range keys {
		if v := strings.TrimSpace(m.fields[normalizeHeader(name)]); v != "" {
			return v
		}
	}
	return ""
}

func readMaterialFile(text, source string) ([]materialRow, []string, error) {
	text = strings.TrimPrefix(text, "\ufeff")
	rows := []materialRow{}
	if source == "json" {
		var raw []json.RawMessage
		if err := json.Unmarshal([]byte(text), &raw); err != nil || raw == nil {
			return nil, nil, errors.New("请使用 UTF-8 编码的 JSON 对象数组，每条记录需要标题。")
		}
		for i, record := range raw {
			row := materialRow{line: i + 1, json: record, fields: map[string]string{}}
			var object map[string]any
			d := json.NewDecoder(bytes.NewReader(record))
			d.UseNumber()
			if err := d.Decode(&object); err != nil || object == nil {
				row.problem = "选题应是包含标题的 JSON 对象"
			}
			for key, value := range object {
				switch t := value.(type) {
				case string:
					row.fields[normalizeHeader(key)] = t
				case json.Number:
					row.fields[normalizeHeader(key)] = t.String()
				}
			}
			rows = append(rows, row)
		}
		return rows, nil, nil
	}
	r := csv.NewReader(strings.NewReader(text))
	r.FieldsPerRecord = -1
	r.TrimLeadingSpace = true
	header, err := r.Read()
	if err != nil {
		return nil, nil, errors.New("CSV 表头无法读取，请确认文件非空且使用 UTF-8 编码。")
	}
	headers := make([]string, len(header))
	for i, name := range header {
		headers[i] = normalizeHeader(name)
	}
	if headerIndex(headers, "title", "标题", "name", "名称") < 0 {
		return nil, nil, errors.New("CSV 第 1 行缺少「标题」或 title 列。")
	}
	for {
		c, err := r.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			if pe, ok := err.(*csv.ParseError); ok {
				return nil, nil, fmt.Errorf("CSV 第 %d 行第 %d 列格式错误，请检查引号及分隔符。尚未写入。", pe.Line, pe.Column)
			}
			return nil, nil, err
		}
		line, _ := r.FieldPos(0)
		row := materialRow{line: line, csv: c, fields: map[string]string{}}
		if len(c) > len(headers) {
			row.problem = "列数超过表头，请检查含逗号的字段是否已用双引号包住"
		}
		for i, name := range headers {
			row.fields[name] = cell(c, i)
		}
		rows = append(rows, row)
	}
	return rows, header, nil
}

func (row materialRow) parse(source string) (parsedRef, string) {
	if row.problem != "" {
		return parsedRef{}, row.problem
	}
	title := row.get("title", "标题", "name", "名称")
	if title == "" {
		return parsedRef{}, "标题为空"
	}
	link := row.get("url", "链接", "link")
	if link != "" {
		u, err := url.Parse(link)
		if err != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil {
			return parsedRef{}, "链接需要完整的 http:// 或 https:// 地址，也可留空"
		}
	}
	platform := row.get("platform", "平台")
	switch strings.ToLower(platform) {
	case "抖音", "douyin":
		platform = "douyin"
	case "小红书", "xiaohongshu", "xhs":
		platform = "xiaohongshu"
	case "youtube", "github":
		platform = strings.ToLower(platform)
	}
	p := parsedRef{Source: source, Title: title, URL: strPtrOrNil(link),
		Author: row.get("author", "作者"), SourceItemID: strPtrOrNil(row.get("sourceItemId", "itemId", "作品id", "编号", "id")),
		PublishedAt: strPtrOrNil(row.get("publishedAt", "发布时间", "date", "日期")),
		ContentText: row.get("contentText", "content", "正文", "内容", "summary", "摘要", "desc", "description"),
		Platform:    platform, Category: row.get("category", "分类")}
	for _, metric := range []struct {
		target **int64
		names  []string
	}{
		{&p.Views, []string{"播放", "views", "播放量", "play"}},
		{&p.Likes, []string{"点赞", "likes", "点赞量"}},
		{&p.Comments, []string{"评论", "comments", "评论量"}},
		{&p.Shares, []string{"转发", "shares", "转发量", "分享", "分享量"}},
		{&p.Fans, []string{"粉丝", "fans", "粉丝数"}},
		{&p.Collects, []string{"收藏", "collects", "favorites", "收藏量"}},
	} {
		raw := row.get(metric.names...)
		switch strings.ToLower(raw) {
		case "", "-", "—", "未知", "null", "n/a":
			continue
		}
		value := parseMetricValue(raw)
		if value == nil || *value < 0 {
			return parsedRef{}, metric.names[0] + "不是有效的非负数，未知可留空"
		}
		*metric.target = value
	}
	return p, ""
}

func (s *Server) importMaterialFile(w http.ResponseWriter, args []json.RawMessage, source string) {
	text, ok := s.textArgOrUnsupported(w, args, "请选择非空的 UTF-8 文件。")
	if !ok {
		return
	}
	rows, header, err := readMaterialFile(text, source)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	if len(rows) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "文件没有可导入的记录。")
		return
	}
	tx, err := s.Store.DB.Begin()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer tx.Rollback()

	// Snapshot URLs once, not a full scan for every input row. Do not touch a
	// different source's record, even if the URL already exists in a hidden list.
	type identity struct{ id, link string }
	byURL := map[string]string{}
	bySourceID := map[string]identity{}
	existing, err := tx.Query(`SELECT id,source,coalesce(source_item_id,''),coalesce(url,'') FROM references_items
     WHERE url IS NOT NULL OR (source=? AND source_item_id IS NOT NULL)`, source)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	for existing.Next() {
		var id, kind, sourceID, link string
		if err = existing.Scan(&id, &kind, &sourceID, &link); err != nil {
			existing.Close()
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		link = strings.TrimSpace(link)
		if link != "" {
			byURL[link] = id
		}
		if kind == source && sourceID != "" {
			bySourceID[sourceID] = identity{id, link}
		}
	}
	if err = existing.Err(); err != nil {
		existing.Close()
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	existing.Close()

	failures := []map[string]any{}
	duplicates := []map[string]any{}
	var csvText bytes.Buffer
	retryCSV := csv.NewWriter(&csvText)
	if header != nil {
		_ = retryCSV.Write(header)
	}
	retryJSON := []json.RawMessage{}
	fail := func(row materialRow, message string) {
		failures = append(failures, map[string]any{"row": row.line, "message": message})
		if source == "csv" {
			_ = retryCSV.Write(row.csv)
		} else {
			retryJSON = append(retryJSON, row.json)
		}
	}
	inserted, updated := 0, 0
	touched := map[string]bool{}
	for _, row := range rows {
		p, problem := row.parse(source)
		if problem != "" {
			fail(row, problem)
			continue
		}
		link, sid := "", ""
		if p.URL != nil {
			link = *p.URL
		}
		if p.SourceItemID != nil {
			sid = *p.SourceItemID
		}
		old := bySourceID[sid]
		// Explicit source IDs retain the legacy update behavior. A repeated row in
		// the same file or a URL owned by another record is never an update.
		if touched[old.id] || (byURL[link] != "" && byURL[link] != old.id) {
			duplicates = append(duplicates, map[string]any{"row": row.line, "message": "链接或编号重复，已保留原素材"})
			continue
		}
		if old.link != "" && link != "" && old.link != link {
			fail(row, "该编号已关联其他链接，请核对编号")
			continue
		}
		now := store.NowISO()
		id := old.id
		if id != "" {
			_, err = tx.Exec(`UPDATE references_items SET title=?, url=coalesce(?,url), author=coalesce(nullif(?,''),author),
      published_at=coalesce(?,published_at), views=coalesce(?,views), likes=coalesce(?,likes), comments=coalesce(?,comments),
      shares=coalesce(?,shares), fans=coalesce(?,fans), collects=coalesce(?,collects), content_text=coalesce(nullif(?,''),content_text),
      platform=coalesce(nullif(?,''),platform), category=coalesce(nullif(?,''),category), updated_at=? WHERE id=?`,
				p.Title, p.URL, p.Author, p.PublishedAt, p.Views, p.Likes, p.Comments, p.Shares, p.Fans, p.Collects, p.ContentText, p.Platform, p.Category, now, id)
		} else {
			id = newUUID()
			if p.Platform == "" {
				p.Platform = "web"
			}
			if p.Category == "" {
				p.Category = "待分类"
			}
			_, err = tx.Exec(`INSERT INTO references_items(id,source,source_item_id,url,title,author,published_at,observed_at,
      views,likes,comments,shares,fans,collects,content_text,created_at,updated_at,platform,category)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
				id, source, p.SourceItemID, p.URL, p.Title, p.Author, p.PublishedAt, now, p.Views, p.Likes, p.Comments, p.Shares, p.Fans, p.Collects, p.ContentText, now, now, p.Platform, p.Category)
		}
		if err != nil {
			fail(row, "无法保存该条："+err.Error())
			continue
		}
		if old.id == "" {
			inserted++
		} else {
			updated++
		}
		touched[id] = true
		if link != "" {
			byURL[link] = id
		}
		if sid != "" {
			bySourceID[sid] = identity{id, link}
		}
	}
	if err = tx.Commit(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	retry := ""
	if len(failures) > 0 {
		if source == "csv" {
			retryCSV.Flush()
			retry = csvText.String()
		} else {
			data, _ := json.MarshalIndent(retryJSON, "", "  ")
			retry = string(data)
		}
	}
	writeOK(w, map[string]any{"total": len(rows), "inserted": inserted, "updated": updated, "skipped": len(duplicates),
		"failed": failures, "duplicates": duplicates, "retryText": retry})
}
