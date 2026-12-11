package api

import (
	"encoding/json"
	"net/http"
	"time"
)

// ---------- automatic episode reviews (distilled workflow) ----------

type reviewsAutoSetting struct {
	Enabled  bool   `json:"enabled"`
	Hour     int    `json:"hour"`
	LastDate string `json:"lastDate,omitempty"`
}

func (s *Server) reviewsAutoSetting() reviewsAutoSetting {
	var cfg reviewsAutoSetting
	if ok, _ := s.Store.GetSetting("reviews.auto", &cfg); !ok {
		return reviewsAutoSetting{Hour: 21}
	}
	if cfg.Hour <= 0 || cfg.Hour > 23 {
		cfg.Hour = 21
	}
	return cfg
}

func (s *Server) handleReviewsAutoInfo(w http.ResponseWriter, args []json.RawMessage) {
	cfg := s.reviewsAutoSetting()
	writeOK(w, map[string]any{"enabled": cfg.Enabled, "hour": cfg.Hour, "lastDate": cfg.LastDate})
}

func (s *Server) handleSaveReviewsAuto(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	cfg := s.reviewsAutoSetting()
	if v, present := obj["enabled"]; present {
		cfg.Enabled = v == true
	}
	if v, ok := obj["hour"].(float64); ok && v >= 0 && v <= 23 {
		cfg.Hour = int(v)
	}
	if err := s.Store.SetSetting("reviews.auto", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"enabled": cfg.Enabled, "hour": cfg.Hour, "lastDate": cfg.LastDate})
}

// StartReviewsAutoLoop generates due 1/3/7-day reviews once per day at the
// configured hour when enabled. Called once from main.
func (s *Server) StartReviewsAutoLoop() {
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			cfg := s.reviewsAutoSetting()
			if !cfg.Enabled {
				continue
			}
			now := time.Now()
			if now.Hour() != cfg.Hour || now.Minute() > 5 {
				continue
			}
			today := now.Format("2006-01-02")
			if cfg.LastDate == today {
				continue
			}
			todayStart := now.Format("2006-01-02") + "T00:00:00"
			for _, milestone := range []int{1, 3, 7} {
				var count int
				_ = s.Store.DB.QueryRow(
					`SELECT COUNT(*) FROM episode_reviews WHERE milestone_day = ? AND created_at >= ?`,
					milestone, todayStart).Scan(&count)
				if count > 0 {
					continue
				}
				_, code, _ := s.generateEpisodeReviewInternal(milestone, "", false)
				_ = code // ERR_NOT_FOUND just means nothing due today
			}
			cfg.LastDate = today
			_ = s.Store.SetSetting("reviews.auto", cfg)
		}
	}()
}
