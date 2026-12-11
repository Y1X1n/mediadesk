package api

import (
	"encoding/json"
	"net/http"

	"mediadesk-go/internal/analytics"
)

func (s *Server) feishuConfig() map[string]any {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("feishu.config", &cfg); !ok || cfg == nil {
		cfg = map[string]any{"webhook": ""}
	}
	if _, ok := cfg["webhook"]; !ok {
		cfg["webhook"] = ""
	}
	return cfg
}

func (s *Server) handleSaveFeishu(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	webhook := strField(obj, "webhook")
	if webhook != "" && !analytics.IsFeishuWebhook(webhook) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "飞书 Webhook 必须是 open.feishu.cn 的 https 地址。")
		return
	}
	cfg := map[string]any{"webhook": webhook}
	if err := s.Store.SetSetting("feishu.config", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, cfg)
}

func (s *Server) handleTestFeishu(w http.ResponseWriter) {
	webhook, _ := s.feishuConfig()["webhook"].(string)
	ok, msg := analytics.TestFeishuWebhook(webhook, nil)
	if !ok {
		writeOK(w, map[string]any{"ok": false, "error": msg})
		return
	}
	writeOK(w, map[string]any{"ok": true})
}
