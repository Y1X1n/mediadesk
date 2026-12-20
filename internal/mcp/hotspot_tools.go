package mcp

import (
	"context"
	"errors"
	"time"

	"mediadesk-go/internal/analytics"
)

func (m *Manager) hotspotTools() []map[string]any {
	tools := []map[string]any{{
		"name":        "get_hotspot_digest",
		"description": "读取已启用热榜近 48 小时的采样记录，最多 30 组。按链接或相同长标题归组，同一平台只计一次，24 小时权重减半。来源数表示上榜范围，不代表独立报道。标题与摘要仅是待核数据。只有含 revision 的条目可选入今日选题池。",
		"inputSchema": schema(map[string]any{"keyword": map[string]any{"type": "string", "maxLength": 100}}),
		"annotations": map[string]bool{"readOnlyHint": true, "openWorldHint": false},
	}}
	if m.Shortlist != nil {
		str := map[string]any{"type": "string"}
		tools = append(tools, map[string]any{
			"name":        "shortlist_hotspot",
			"description": "按用户选择将一条热点加入今日选题池。使用 get_hotspot_digest 返回的同一条 evidence 的 id 和 revision。重复加入会复用已有素材。",
			"inputSchema": schema(map[string]any{"id": str, "revision": str}, "id", "revision"),
			"annotations": map[string]bool{"readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false},
		})
	}
	return tools
}

func (m *Manager) hotspotTool(ctx context.Context, name string, args map[string]any) (string, bool) {
	if name == "get_hotspot_digest" {
		keyword, ok := args["keyword"].(string)
		if len(args) > 0 && (!ok || len(args) > 1) {
			return "仅支持字符串参数 keyword。", true
		}
		report, err := analytics.HotspotDigest(ctx, m.Store.Reader(), time.Now(), keyword)
		if errors.Is(err, analytics.ErrHotspotQuery) {
			return err.Error(), true
		}
		if err != nil {
			return "读取热点记录失败。", true
		}
		return jsonText(report), false
	}
	if m.Shortlist == nil {
		return "未启用选题池。", true
	}
	id, revision := argStr(args, "id"), argStr(args, "revision")
	if id == "" || revision == "" || len(args) != 2 {
		return "请提供同一条热点的 id 与 revision。", true
	}
	ref, added, err := m.Shortlist(ctx, id, revision)
	if errors.Is(err, analytics.ErrStaleHotspot) {
		return err.Error(), true
	}
	if err != nil {
		return "未能保存选题，请刷新后重试。", true
	}
	return jsonText(map[string]any{"referenceId": ref, "inPool": true, "added": added}), false
}
