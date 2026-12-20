// Package workflow holds the content-research pipeline as machine-readable
// data: nodes are steps, edges are order, and every node carries the RPC that
// performs it plus its gates and inputs/outputs. The same definition feeds the
// UI step rail and AI consumers (MCP), so function and logic never diverge.
// Pure domain: standard library only, no SQL/HTTP/OS.
package workflow

import "encoding/json"

// Kind classifies what a node does.
const (
	KindAction = "action" // a human-triggered collection / navigation step
	KindAI     = "ai"     // an online-model step with a strict JSON contract
	KindGate   = "gate"   // a compliance / quality gate (info or blocker)
)

// Node is one step of the pipeline.
type Node struct {
	ID      string   `json:"id"`
	Label   string   `json:"label"`
	Kind    string   `json:"kind"`
	Page    string   `json:"page"`
	RPC     string   `json:"rpc"`
	Inputs  []string `json:"inputs"`
	Outputs []string `json:"outputs"`
	Gates   []string `json:"gates"`
	Note    string   `json:"note"`
}

// Edge orders two nodes; Label explains the transition in data, not prose.
type Edge struct {
	From  string `json:"from"`
	To    string `json:"to"`
	Label string `json:"label"`
}

// Definition is the single source of truth for the pipeline.
type Definition struct {
	Version int    `json:"version"`
	Title   string `json:"title"`
	Nodes   []Node `json:"nodes"`
	Edges   []Edge `json:"edges"`
}

// SOP returns the content-research pipeline definition.
func SOP() Definition {
	nodes := []Node{
		{ID: "source", Label: "找号 / 找片", Kind: KindAction, Page: "creators", RPC: "creators.addManual",
			Inputs: []string{"主页链接或关键词"}, Outputs: []string{"tracked_creators"},
			Note: "站外看到同型作者→贴主页链接；或热榜/搜索找单条视频"},
		{ID: "sync", Label: "同步作品", Kind: KindAction, Page: "creators", RPC: "creators.syncWorks",
			Inputs: []string{"creatorId"}, Outputs: []string{"creator_works(全字段)"},
			Note: "douyin-dl 元数据优先，Chrome CDP 兜底；只在点击后抓"},
		{ID: "transcript", Label: "自动逐字稿", Kind: KindAI, Page: "radar", RPC: "radar.autoTranscript",
			Inputs: []string{"referenceId(抖音作品链接)"}, Outputs: []string{"content_text"},
			Gates: []string{"正文≥30字才进拆解"}, Note: "下载视频+本地 Whisper，不手工粘贴"},
		{ID: "deconstruct", Label: "爆款拆解", Kind: KindAI, Page: "radar", RPC: "deconstruct.run",
			Inputs: []string{"标题+正文"}, Outputs: []string{"hook/structure/goldenLines/takeaways"},
			Note: "钩子/结构/情绪转折/金句/转化设计"},
		{ID: "breakdown", Label: "深度拆解", Kind: KindAI, Page: "topics", RPC: "breakdown.runBatch",
			Inputs: []string{"referenceIds"}, Outputs: []string{"summary/structure/insights/risks/reusePlan"},
			Gates: []string{"抖音 url_fetch 正文<30字拒绝"}, Note: "五层骨相+可复用计划"},
		{ID: "framework", Label: "选框架+填事实", Kind: KindAction, Page: "frameworks", RPC: "frameworks.fromBreakdown",
			Inputs: []string{"requiredFacts(真实事实)"}, Outputs: []string{"fact_inputs"},
			Gates: []string{"事实未确认不生成"}, Note: "框架带必填真实事实，防编造"},
		{ID: "generate", Label: "生成口播+分镜", Kind: KindAI, Page: "radar", RPC: "radar.generateViralCopy",
			Inputs: []string{"结构骨架+产品事实"}, Outputs: []string{"script+storyboard"},
			Gates: []string{"不编造参数/功效", "未知用【】占位"}, Note: "自然口语，禁电报体"},
		{ID: "gates", Label: "底线门禁", Kind: KindGate, Page: "workspace", RPC: "copy.scan",
			Inputs: []string{"script"}, Outputs: []string{"blockers+infos"},
			Gates: []string{"空画面/夸大违规词/事实未确认/缺不含声明=blocker", "字数与秒数仅info"},
			Note: "问候语不拦；不限制字数"},
		{ID: "save", Label: "定稿落盘", Kind: KindAction, Page: "workspace", RPC: "playbook.saveFinalScript",
			Inputs: []string{"通过门禁的稿"}, Outputs: []string{"scripts_final/ + 版本快照"},
			Note: "落盘保留引用快照"},
		{ID: "variants", Label: "V1–V5 变体", Kind: KindAI, Page: "workspace", RPC: "writing.variants",
			Inputs: []string{"定稿"}, Outputs: []string{"5 变体"}, Note: "后段锁定"},
		{ID: "review", Label: "回收复盘", Kind: KindAction, Page: "performance", RPC: "analytics.overview",
			Inputs: []string{"已发布表现"}, Outputs: []string{"诊断+下期选题"},
			Note: "诊断漏斗一次只改一个变量"},
	}
	edges := []Edge{
		{From: "source", To: "sync", Label: "加入对标后同步"},
		{From: "sync", To: "transcript", Label: "挑作品转参考"},
		{From: "transcript", To: "deconstruct", Label: "有正文才能拆"},
		{From: "deconstruct", To: "breakdown", Label: "结构→深度"},
		{From: "breakdown", To: "framework", Label: "复用计划→框架"},
		{From: "framework", To: "generate", Label: "事实确认后生成"},
		{From: "generate", To: "gates", Label: "稿过门禁"},
		{From: "gates", To: "save", Label: "通过才落盘"},
		{From: "save", To: "variants", Label: "定稿裂变"},
		{From: "variants", To: "review", Label: "发布后回收"},
		{From: "review", To: "source", Label: "复盘反哺找号"},
	}
	return Definition{Version: 1, Title: "内容研究流水线", Nodes: nodes, Edges: edges}
}

// JSON renders the definition for RPC / MCP consumers.
func JSON() string {
	raw, err := json.Marshal(SOP())
	if err != nil {
		return "{}"
	}
	return string(raw)
}