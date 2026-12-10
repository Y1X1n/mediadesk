package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/url"
	"time"
)

func isFeishuWebhook(webhook string) bool {
	u, err := url.Parse(webhook)
	return err == nil && u.Scheme == "https" && u.Hostname() == "open.feishu.cn"
}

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
	if webhook != "" && !isFeishuWebhook(webhook) {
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
	if webhook == "" {
		writeOK(w, map[string]any{"ok": false, "error": "先填 webhook"})
		return
	}
	if !isFeishuWebhook(webhook) {
		writeOK(w, map[string]any{"ok": false, "error": "Webhook 必须是 open.feishu.cn 的 https 地址。"})
		return
	}
	payload, _ := json.Marshal(map[string]any{
		"msg_type": "text",
		"content":  map[string]any{"text": "MediaDesk · 集成测试 ✅\n这是一条从 MediaDesk 发出的测试消息。"},
	})
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Post(webhook, "application/json", bytes.NewReader(payload))
	if err != nil {
		writeOK(w, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	defer resp.Body.Close()
	var reply map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&reply)
	if code, ok := reply["code"].(float64); ok && code != 0 {
		msg, _ := reply["msg"].(string)
		if msg == "" {
			msg = "飞书返回错误"
		}
		writeOK(w, map[string]any{"ok": false, "error": msg})
		return
	}
	writeOK(w, map[string]any{"ok": true})
}
