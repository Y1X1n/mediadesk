package playbook

import (
	"strings"
)

const (
	CorpusHook          = "hook"
	CorpusStructure     = "structure"
	CorpusProof         = "proof"
	CorpusPainQuote     = "pain_quote"
	CorpusTransitionCTA = "transition_cta"
	CorpusAntiPattern   = "anti_pattern"
)

var corpusCategories = []string{
	CorpusHook, CorpusStructure, CorpusProof, CorpusPainQuote, CorpusTransitionCTA, CorpusAntiPattern,
}

func CorpusCategories() []string { return append([]string(nil), corpusCategories...) }

func ValidateCorpusCategory(category string) bool {
	for _, c := range corpusCategories {
		if c == category {
			return true
		}
	}
	return false
}

func CorpusCategoryLabel(category string) string {
	switch category {
	case CorpusHook:
		return "开头钩子"
	case CorpusStructure:
		return "视频结构"
	case CorpusProof:
		return "画面证明"
	case CorpusPainQuote:
		return "痛点原话"
	case CorpusTransitionCTA:
		return "转折与收口"
	case CorpusAntiPattern:
		return "避坑反例"
	}
	return category
}

type CorpusItem struct {
	ID         string         `json:"id,omitempty"`
	ProductID  *string        `json:"productId,omitempty"`
	Category   string         `json:"category"`
	Title      string         `json:"title"`
	Content    string         `json:"content"`
	Meta       map[string]any `json:"meta,omitempty"`
	Tags       []string       `json:"tags"`
	SourceType string         `json:"sourceType,omitempty"`
	SourceID   string         `json:"sourceId,omitempty"`
	UsageCount int            `json:"usageCount,omitempty"`
	WinCount   int            `json:"winCount,omitempty"`
	CreatedAt  string         `json:"createdAt,omitempty"`
	UpdatedAt  string         `json:"updatedAt,omitempty"`
}

// CitationSnapshot freezes referenced content into a script so later deletion
// of the original asset or corpus card never breaks an already saved script.
type CitationSnapshot struct {
	Kind       string         `json:"kind"` // fact | corpus | breakdown | asset | mother
	ID         string         `json:"id"`
	Title      string         `json:"title"`
	Content    string         `json:"content"`
	Meta       map[string]any `json:"meta,omitempty"`
	CapturedAt string         `json:"capturedAt,omitempty"`
}

func ValidCitationKind(kind string) bool {
	switch kind {
	case "fact", "corpus", "breakdown", "asset", "mother":
		return true
	}
	return false
}

func cleanCorpusTags(tags []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, tag := range tags {
		tag = strings.TrimSpace(tag)
		if tag == "" || seen[tag] {
			continue
		}
		seen[tag] = true
		out = append(out, tag)
		if len(out) >= 8 {
			break
		}
	}
	return out
}

func corpusCard(category, title, content string, tags []string, meta map[string]any) (CorpusItem, bool) {
	category = strings.TrimSpace(category)
	title = strings.TrimSpace(title)
	content = strings.TrimSpace(content)
	if !ValidateCorpusCategory(category) || content == "" {
		return CorpusItem{}, false
	}
	if title == "" {
		title = CorpusCategoryLabel(category)
	}
	if meta == nil {
		meta = map[string]any{}
	}
	return CorpusItem{
		Category: category, Title: title, Content: content,
		Meta: meta, Tags: cleanCorpusTags(tags), SourceType: "breakdown",
	}, true
}

// ExtractCorpusCandidates merges model-suggested cards with deterministic
// extraction from the five-layer breakdown, returning 2–5 atomic cards.
func ExtractCorpusCandidates(bd ReferenceBreakdown) []CorpusItem {
	out := []CorpusItem{}
	seen := map[string]bool{}
	add := func(c CorpusItem, ok bool) {
		if !ok {
			return
		}
		key := c.Category + "|" + c.Content
		if seen[key] {
			return
		}
		seen[key] = true
		c.Tags = cleanCorpusTags(c.Tags)
		if len(out) < 5 {
			out = append(out, c)
		}
	}
	for _, s := range bd.SuggestedCorpus {
		item, ok := corpusCard(s.Category, s.Title, s.Content, s.Tags, s.Meta)
		add(item, ok)
	}
	if bd.HookAnatomy.OpeningCopy != "" || bd.HookAnatomy.StopScrollWhy != "" {
		content := strings.TrimSpace(strings.Join(nonEmptyStrings(
			bd.HookAnatomy.FirstFrameVisual, bd.HookAnatomy.OpeningCopy, bd.HookAnatomy.OverlayText, bd.HookAnatomy.StopScrollWhy,
		), "；"))
		title := "开头钩子 · " + firstNonEmpty(bd.HookAnatomy.HookCategory, bd.HookSix.FirstFrame)
		meta := map[string]any{"hookCategory": bd.HookAnatomy.HookCategory, "payoffTimeSec": bd.HookAnatomy.PayoffTimeSec}
		add(corpusCard(CorpusHook, title, content, []string{bd.HookAnatomy.HookCategory}, meta))
	} else if bd.HookSix.FirstFrame != "" {
		content := strings.TrimSpace(strings.Join(nonEmptyStrings(bd.HookSix.FirstFrame, bd.HookSix.WhyStay, bd.HookSix.Payoff), "；"))
		add(corpusCard(CorpusHook, "旧版拆片钩子", content, nil, map[string]any{"legacy": true}))
	}
	if len(bd.StructureBeats.Beats) > 0 || bd.StructureBeats.StructureType != "" {
		parts := []string{}
		for _, b := range bd.StructureBeats.Beats {
			seg := strings.TrimSpace(strings.Join(nonEmptyStrings(b.Stage, b.VisualMove, b.CopyFunction), " / "))
			if seg != "" {
				parts = append(parts, seg)
			}
		}
		meta := map[string]any{"structureType": bd.StructureBeats.StructureType, "totalSec": bd.StructureBeats.TotalSec}
		add(corpusCard(CorpusStructure, "结构骨架 · "+firstNonEmpty(bd.StructureBeats.StructureType, "观察节拍"), strings.Join(parts, " → "), []string{bd.StructureBeats.StructureType}, meta))
	}
	if bd.ProofEngine.KeyProofAction != "" || bd.ProofEngine.ProofType != "" {
		content := strings.TrimSpace(strings.Join(nonEmptyStrings(bd.ProofEngine.ProofType, bd.ProofEngine.KeyProofAction, bd.ProofEngine.Reproducibility), "；"))
		add(corpusCard(CorpusProof, "画面证明动作", content, []string{bd.ProofEngine.Reproducibility}, map[string]any{"proofType": bd.ProofEngine.ProofType, "reproducibility": bd.ProofEngine.Reproducibility}))
	}
	if len(bd.CopyAndRetention.RetentionHooks) > 0 {
		add(corpusCard(CorpusTransitionCTA, "中段防划走转折", strings.Join(bd.CopyAndRetention.RetentionHooks, "；"), nil, map[string]any{"source": "retention"}))
	}
	pains := bd.CopyAndRetention.CommentPainPoints
	if len(pains) == 0 {
		pains = bd.CommentPainPoints
	}
	if len(pains) > 0 {
		add(corpusCard(CorpusPainQuote, "热评真实追问", strings.Join(pains, "；"), nil, map[string]any{"source": "comments"}))
	}
	if len(bd.Migration.FactRedlines) > 0 {
		add(corpusCard(CorpusAntiPattern, "迁移红线提醒", strings.Join(bd.Migration.FactRedlines, "；"), nil, map[string]any{"source": "factRedlines"}))
	}
	for i := range out {
		if len(out[i].Tags) == 0 {
			out[i].Tags = []string{}
		}
		if out[i].Meta == nil {
			out[i].Meta = map[string]any{}
		}
	}
	return out
}

func nonEmptyStrings(vals ...string) []string {
	out := make([]string, 0, len(vals))
	for _, v := range vals {
		if s := strings.TrimSpace(v); s != "" {
			out = append(out, s)
		}
	}
	return out
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}
