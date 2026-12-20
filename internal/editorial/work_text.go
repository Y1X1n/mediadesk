package editorial

import (
	"mediadesk-go/internal/corpus"
	"strings"
)

type WorkText struct {
	AccountID string `json:"accountId"`
	URL       string `json:"url"`
	Text      string `json:"text"`
}

func (s *Service) attachTranscript(t *Track, in Input) error {
	if !in.Confirmed || clean(in.Text) == "" || len(in.Text) > 200000 {
		return invalid("请核对原稿，正文不能为空或超过 200 KB")
	}
	key := strings.TrimPrefix(in.SourceID, "popular:")
	_, _, board := s.research(t)
	for _, m := range board.Rows {
		if m.ID != key {
			continue
		}
		if m.Text != "" || m.AccountID == "" {
			return invalid("已有原稿，请先刷新核对")
		}
		if t.Transcripts == nil {
			t.Transcripts = map[string]WorkText{}
		}
		t.Transcripts[key] = WorkText{m.AccountID, m.URL, in.Text}
		return nil
	}
	return invalid("作品已移出当前研究范围")
}
func (s *Service) linkReferences(r *Research, t *Track) {
	wanted := map[string][]int{}
	for i := range r.Rows {
		m := &r.Rows[i]
		if clean(m.Text) != "" {
			m.TextOrigin = "账号原稿"
		} else {
			m.Text = ""
		}
		if v, ok := t.Transcripts[m.ID]; ok && v.AccountID == m.AccountID && v.URL == m.URL && m.Text == "" {
			m.Text = v.Text
			m.TextOrigin = "本赛道补录"
		}
		if m.URL != "" {
			k := corpus.Key(m.URL)
			wanted[k] = append(wanted[k], i)
		}
	}
	if len(wanted) == 0 {
		return
	}
	rows, err := s.DB.Query(`SELECT id,url,platform,coalesce(content_text,'') FROM references_items
        WHERE status='active' AND url IS NOT NULL AND url<>'' ORDER BY updated_at DESC,id`)
	if err != nil {
		r.Notes = append(r.Notes, "关联原稿暂时不可用")
		return
	}
	defer rows.Close()
	r.References = map[string]string{}
	for rows.Next() {
		var id, url, platform, body string
		if rows.Scan(&id, &url, &platform, &body) != nil || !corpus.IsPlatform(platform) || corpus.PlatformOf(url) != platform {
			continue
		}
		for _, i := range wanted[corpus.Key(url)] {
			m := &r.Rows[i]
			if m.Platform != platform || r.References[m.ID] != "" {
				continue
			}
			r.References[m.ID] = id
			if m.Text == "" && clean(body) != "" {
				m.Text = body
				m.TextOrigin = "同链接资料库原文"
			}
		}
	}
	if rows.Err() != nil {
		r.Notes = append(r.Notes, "部分关联原稿读取失败")
	}
}
