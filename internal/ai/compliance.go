package ai

import (
	"fmt"
	"regexp"
	"sort"
	"unicode/utf8"
)

// Platform-rule lexicon groups (see docs/NEW-MEDIA-SOP.md): absolute claims,
// credential/professional claims, engagement bait, and off-platform
// diversion. Categories map to《抖音创作者管理规范》/《小红书社区公约》
// redline families; severity drives frontend highlighting only.
type complianceGroup struct {
	category     string
	severity     string
	terms        []string
	replacements map[string]string
}

var complianceGroups = []complianceGroup{
	{
		category: "绝对化/风险用语",
		severity: "medium",
		terms: []string{
			"根治", "特效", "百分百", "100%", "第一名", "唯一", "永久", "立竿见影", "包治",
			"无效退款", "稳赚", "躺赚", "暴富", "最强", "顶级", "官方推荐",
		},
		replacements: map[string]string{
			"根治": "改善", "特效": "见效", "百分百": "很大程度", "100%": "几乎全部",
			"第一名": "排名靠前", "唯一": "少有", "永久": "长期", "立竿见影": "较快见效",
			"包治": "针对性改善", "无效退款": "不承诺退款结果", "稳赚": "有机会获益",
			"躺赚": "省力获益", "暴富": "快速增收", "最强": "很强", "顶级": "优质",
			"官方推荐": "受到推荐",
		},
	},
	{
		category: "资质/专业声称",
		severity: "high",
		terms: []string{
			"保证收益", "稳赚不赔", "荐股", "包治百病", "药到病除", "包过", "无副作用",
		},
		replacements: map[string]string{
			"保证收益": "可能带来收益", "稳赚不赔": "存在不确定性", "荐股": "分享思路",
			"包治百病": "针对性改善", "药到病除": "因人而异", "包过": "争取通过",
			"无副作用": "副作用因人而异",
		},
	},
	{
		category: "诱导互动",
		severity: "medium",
		terms: []string{
			"点赞关注", "一键三连", "关注我不迷路", "转发抽奖", "长按点赞", "求关注", "点个关注",
		},
		replacements: map[string]string{},
	},
	{
		category: "站外导流",
		severity: "high",
		terms: []string{
			"加微信", "加我微信", "私信我领", "扫码领取", "私聊我", "加好友", "薇信",
		},
		replacements: map[string]string{
			"加微信": "平台内咨询", "加我微信": "平台内咨询", "私信我领": "私信咨询",
			"扫码领取": "领取", "私聊我": "私信我", "加好友": "关注我", "薇信": "私信",
		},
	},
}

var complianceHighTerms = map[string]bool{
	"根治": true, "包治": true, "百分百": true, "100%": true, "无效退款": true,
}

type compliancePattern struct {
	re          *regexp.Regexp
	category    string
	severity    string
	replacement string
	reason      string
}

// compliancePatterns catch what fixed terms cannot enumerate: contact
// details (diversion) and time+effect claims (广审 high-risk pattern:
// a concrete timeframe paired with an efficacy promise must be fuzzed
// into first-person experience language).
var compliancePatterns = []compliancePattern{
	{regexp.MustCompile(`1[3-9]\d{9}`), "站外导流", "high", "删除联系方式，引导平台内咨询", "疑似手机号，平台禁止站外导流"},
	{regexp.MustCompile(`(?i)(微信|vx|v信|qq)\s*[:：]?\s*[a-zA-Z][a-zA-Z0-9_-]{3,}`), "站外导流", "high", "删除联系方式，引导平台内咨询", "疑似微信/QQ 号，平台禁止站外导流"},
	{regexp.MustCompile(`(?i)(微信|vx|v信|qq)\s*[:：]?\s*\d{5,}`), "站外导流", "high", "删除联系方式，引导平台内咨询", "疑似微信/QQ 号，平台禁止站外导流"},
	{regexp.MustCompile(`\d{1,4}\s*(?:秒|分钟|小时|天|周).{0,14}?(?:祛斑|淡斑|美白|祛痘|减肥|瘦身|见效|起效|缓解|改善|消失|变白|提升|抗衰|除皱)`), "资质/专业声称", "high", "用体感描述代替时间数字，如「用了一阵子，感觉好多了」", "时间+功效承诺（广审高危）：去掉时间或功效承诺，用第一人称体感代替数字"},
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
	ManualOnly      bool   `json:"manualOnly,omitempty"`
}

type rawComplianceHit struct {
	start, end     int
	text           string
	category       string
	severity       string
	replacement    string
	isRegex        bool
	reasonOverride string
}

// ScanComplianceHits scans text for platform-rule violations.
// Start/End are rune indices; hits are sorted by start, non-overlapping,
// with sequential ids.
func ScanComplianceHits(text string) []ComplianceHit {
	runes := []rune(text)
	raw := []rawComplianceHit{}
	for _, group := range complianceGroups {
		for _, term := range group.terms {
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
					severity := group.severity
					if complianceHighTerms[term] {
						severity = "high"
					}
					raw = append(raw, rawComplianceHit{
						start: i, end: i + len(termRunes), text: term,
						category: group.category, severity: severity,
						replacement: group.replacements[term],
					})
					i += len(termRunes) - 1
				}
			}
		}
	}
	for _, pattern := range compliancePatterns {
		for _, loc := range pattern.re.FindAllStringIndex(text, -1) {
			start := utf8.RuneCountInString(text[:loc[0]])
			end := utf8.RuneCountInString(text[:loc[1]])
			raw = append(raw, rawComplianceHit{
				start: start, end: end, text: text[loc[0]:loc[1]],
				category: pattern.category, severity: pattern.severity,
				replacement: pattern.replacement, isRegex: true, reasonOverride: pattern.reason,
			})
		}
	}
	sort.Slice(raw, func(i, j int) bool {
		if raw[i].start != raw[j].start {
			return raw[i].start < raw[j].start
		}
		return (raw[j].end - raw[j].start) < (raw[i].end - raw[i].start)
	})
	hits := []ComplianceHit{}
	lastEnd := -1
	for _, h := range raw {
		if h.start < lastEnd {
			continue // overlapping hit already kept (earlier start wins)
		}
		lastEnd = h.end
		reason := ""
		if h.reasonOverride != "" {
			reason = h.reasonOverride
		} else if h.isRegex {
			reason = fmt.Sprintf("疑似联系方式「%s」，平台禁止站外导流", h.text)
		} else if h.category == "站外导流" {
			reason = fmt.Sprintf("命中导流表述「%s」，改为平台内私信咨询", h.text)
		} else if h.category == "诱导互动" {
			reason = fmt.Sprintf("命中诱导互动话术「%s」，删去后用自然提问引导互动", h.text)
		} else if h.category == "资质/专业声称" {
			reason = fmt.Sprintf("命中资质/效果声称「%s」，改为有依据的平实表述", h.text)
		} else {
			reason = fmt.Sprintf("命中风险词「%s」，改为可验证的平实表述", h.text)
		}
		hits = append(hits, ComplianceHit{
			ID: fmt.Sprintf("c%d", len(hits)), Start: h.start, End: h.end,
			MatchedText: h.text, Category: h.category, Severity: h.severity,
			Reason: reason, SafeReplacement: h.replacement, Source: "local", ManualOnly: h.isRegex,
		})
	}
	return hits
}
