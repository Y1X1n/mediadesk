package ai

import (
	"fmt"
	"sort"
)

var complianceTerms = []string{
	"根治", "特效", "百分百", "100%", "第一名", "唯一", "永久", "立竿见影", "包治",
	"无效退款", "稳赚", "躺赚", "暴富", "最强", "顶级", "官方推荐",
}

// ComplianceHit is one lexicon hit in scanned copy, shaped for the
// frontend compliance workflow (ids are stable within a single scan).
type ComplianceHit struct {
	ID              string `json:"id"`
	Start           int    `json:"start"`
	End             int    `json:"end"`
	MatchedText     string `json:"matchedText"`
	Category        string `json:"category"`
	Severity        string `json:"severity"`
	Reason          string `json:"reason"`
	SafeReplacement string `json:"safeReplacement"`
	Source          string `json:"source"`
}

var complianceSafeReplacements = map[string]string{
	"根治": "改善", "特效": "见效", "百分百": "很大程度", "100%": "几乎全部",
	"第一名": "排名靠前", "唯一": "少有", "永久": "长期", "立竿见影": "较快见效",
	"包治": "针对性改善", "无效退款": "不承诺退款结果", "稳赚": "有机会获益",
	"躺赚": "省力获益", "暴富": "快速增收", "最强": "很强", "顶级": "优质",
	"官方推荐": "受到推荐",
}

var complianceHighSeverity = map[string]bool{
	"根治": true, "包治": true, "百分百": true, "100%": true, "无效退款": true,
}

// ScanComplianceHits scans text for absolute/risky marketing claims.
// Start/End are rune indices; hits are sorted by start with sequential ids.
func ScanComplianceHits(text string) []ComplianceHit {
	runes := []rune(text)
	type rawHit struct {
		start, end int
		term       string
	}
	raw := []rawHit{}
	for _, term := range complianceTerms {
		termRunes := []rune(term)
		for i := 0; i+len(termRunes) <= len(runes); i++ {
			match := true
			for j := range termRunes {
				if runes[i+j] != termRunes[j] {
					match = false
					break
				}
			}
			if match {
				raw = append(raw, rawHit{start: i, end: i + len(termRunes), term: term})
				i += len(termRunes) - 1
			}
		}
	}
	sort.Slice(raw, func(i, j int) bool { return raw[i].start < raw[j].start })
	hits := []ComplianceHit{}
	for idx, h := range raw {
		severity := "medium"
		if complianceHighSeverity[h.term] {
			severity = "high"
		}
		hits = append(hits, ComplianceHit{
			ID: fmt.Sprintf("c%d", idx), Start: h.start, End: h.end,
			MatchedText: h.term, Category: "绝对化/风险用语", Severity: severity,
			Reason:          fmt.Sprintf("命中风险词「%s」，改为可验证的平实表述", h.term),
			SafeReplacement: complianceSafeReplacements[h.term],
			Source:          "local",
		})
	}
	return hits
}
