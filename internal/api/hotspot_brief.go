package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/analytics"
)

// ---------- daily hotspot brief ----------

type briefItem struct {
	Title       string
	SourceName  string
	URL         string
	AppearCount int
	FirstSeenAt string
}

func (s *Server) collectBriefItems() []briefItem {
	cutoff := time.Now().Add(-24 * time.Hour).UTC().Format("2006-01-02T15:04:05.000Z")
	rows, err := s.Store.DB.Query(
		`SELECT title, source_name, url, appear_count, COALESCE(first_seen_at,'') FROM news_items
		 WHERE `+liveNewsItemFilter+` AND first_seen_at >= ? ORDER BY appear_count DESC, last_seen_at DESC LIMIT 40`, cutoff)
	if err != nil {
		return nil
	}
	defer rows.Close()
	items := []briefItem{}
	for rows.Next() {
		var b briefItem
		if rows.Scan(&b.Title, &b.SourceName, &b.URL, &b.AppearCount, &b.FirstSeenAt) == nil {
			items = append(items, b)
		}
	}
	return items
}

func (s *Server) buildBriefText(ctx context.Context, items []briefItem) string {
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("今日热点简报（%s）\n近 24 小时新增 %d 条：\n", time.Now().Format("01-02"), len(items)))
	for i, it := range items {
		sb.WriteString(fmt.Sprintf("%d. %s（%s，出现 %d 次）\n", i+1, it.Title, it.SourceName, it.AppearCount))
	}
	listText := sb.String()
	if s.AI == nil || len(items) == 0 {
		return listText
	}
	digest, _, err := s.AI.CompleteText(ctx, "utility",
		"你是自媒体情报编辑。基于给定热点标题列表写一段 200 字内的中文简报：归纳今天最值得跟的 3-5 个选题方向，每个方向一句话说明为什么值得做（结合热度与持续性）。不要编造列表外的信息。",
		"热点列表：\n"+listText, 1200)
	if err != nil || strings.TrimSpace(digest) == "" {
		return listText
	}
	return "【AI 简报】\n" + strings.TrimSpace(digest) + "\n\n" + listText
}

func (s *Server) pushBriefText(text string) (bool, string) {
	webhook, _ := s.feishuConfig()["webhook"].(string)
	if strings.TrimSpace(webhook) == "" {
		return false, "未配置飞书 Webhook"
	}
	sent, fallback := analytics.NotifyFeishu(text, webhook)
	if sent {
		return true, ""
	}
	if fallback {
		return false, "飞书推送失败（已回退消息卡片仍失败）"
	}
	return false, "飞书推送失败"
}

func (s *Server) generateAndPushBrief(ctx context.Context, push bool) (string, int, bool, string) {
	items := s.collectBriefItems()
	text := s.buildBriefText(ctx, items)
	pushed := false
	pushErr := ""
	if push {
		pushed, pushErr = s.pushBriefText(text)
	}
	return text, len(items), pushed, pushErr
}

func (s *Server) handleHotspotDailyBrief(w http.ResponseWriter, args []json.RawMessage) {
	push := false
	if obj := argObject(args, 0); obj != nil {
		push = obj["push"] == true
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	text, count, pushed, pushErr := s.generateAndPushBrief(ctx, push)
	writeOK(w, map[string]any{
		"text": text, "itemCount": count, "pushed": pushed, "pushError": pushErr,
	})
}

type briefSetting struct {
	Enabled  bool   `json:"enabled"`
	Hour     int    `json:"hour"`
	LastSent string `json:"lastSent,omitempty"`
}

func (s *Server) briefSetting() briefSetting {
	var cfg briefSetting
	if ok, _ := s.Store.GetSetting("hotspot.brief", &cfg); !ok {
		return briefSetting{Hour: 9}
	}
	if cfg.Hour <= 0 || cfg.Hour > 23 {
		cfg.Hour = 9
	}
	return cfg
}

func (s *Server) handleHotspotBriefInfo(w http.ResponseWriter, args []json.RawMessage) {
	cfg := s.briefSetting()
	writeOK(w, map[string]any{"enabled": cfg.Enabled, "hour": cfg.Hour, "lastSent": cfg.LastSent})
}

func (s *Server) handleSaveHotspotBrief(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	cfg := s.briefSetting()
	if v, present := obj["enabled"]; present {
		cfg.Enabled = v == true
	}
	if v, ok := obj["hour"].(float64); ok && v >= 0 && v <= 23 {
		cfg.Hour = int(v)
	}
	if err := s.Store.SetSetting("hotspot.brief", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"enabled": cfg.Enabled, "hour": cfg.Hour, "lastSent": cfg.LastSent})
}

// StartHotspotBriefLoop pushes the daily brief at the configured hour when
// enabled. Called once from main next to StartUpdateCheck.
func (s *Server) StartHotspotBriefLoop() {
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			cfg := s.briefSetting()
			if !cfg.Enabled {
				continue
			}
			now := time.Now()
			if now.Hour() != cfg.Hour || now.Minute() > 5 {
				continue
			}
			today := now.Format("2006-01-02")
			if cfg.LastSent == today {
				continue
			}
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
			_, _, pushed, _ := s.generateAndPushBrief(ctx, true)
			cancel()
			if pushed {
				cfg.LastSent = today
				_ = s.Store.SetSetting("hotspot.brief", cfg)
			}
		}
	}()
}
