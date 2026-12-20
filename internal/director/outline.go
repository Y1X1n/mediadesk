package director

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"unicode/utf8"

	"mediadesk-go/internal/corpus"
)

type EvidenceRole string

const (
	Signal  EvidenceRole = "signal"
	Pattern EvidenceRole = "pattern"
	Fact    EvidenceRole = "fact"
)

type State string

const (
	NeedIntent   State = "need_intent"
	NeedEvidence State = "need_evidence"
	NeedsRefresh State = "needs_refresh"
	Rejected     State = "rejected"
	Review       State = "ready_for_structure_review"
)

type Source struct {
	ProjectID string
	Revision  string
	Platform  string
	URL       string
	Text      string
	Allowed   []EvidenceRole
	Causal    bool
}

// Project rules and selected sources are provided by the host, not by the model.
type Inputs struct {
	ProjectID string
	Intent    string
	Rules     map[string]string
	Sources   map[string]Source
}

func (in Inputs) Snapshot() string {
	return Seal(in.ProjectID, corpus.Normalize(in.Intent), in.Rules)
}

func (source Source) Stamp() string {
	return Seal(source.ProjectID, source.Revision, source.Platform, source.URL, source.Text, source.Allowed, source.Causal)
}

type Evidence struct {
	ID       string       `json:"id"`
	Role     EvidenceRole `json:"role"`
	SourceID string       `json:"sourceId"`
	Revision string       `json:"revision"`
	Quote    string       `json:"quote"`
}

type Observation struct {
	EvidenceID string `json:"evidenceId"`
	Reading    string `json:"reading"`
	Uncertain  bool   `json:"uncertain,omitempty"`
}
type PatternCard struct {
	Code      string   `json:"code,omitempty"`
	ID        string   `json:"id"`
	Function  string   `json:"function"`
	When      string   `json:"when"`
	AnchorIDs []string `json:"anchorIds"`
}

type Beat struct {
	Code        string   `json:"code,omitempty"`
	ID          string   `json:"id"`
	Purpose     string   `json:"purpose"`
	Claim       string   `json:"claim,omitempty"`
	PatternID   string   `json:"patternId,omitempty"`
	DependsOn   []string `json:"dependsOn,omitempty"`
	EvidenceIDs []string `json:"evidenceIds,omitempty"`
}

type Proposal struct {
	Policy       string        `json:"policy,omitempty"`
	Snapshot     string        `json:"Snapshot"`
	Reason       string        `json:"reason"`
	RuleIDs      []string      `json:"ruleIds"`
	Evidence     []Evidence    `json:"evidence"`
	Observations []Observation `json:"observations,omitempty"`
	Patterns     []PatternCard `json:"patterns,omitempty"`
	Beats        []Beat        `json:"beats"`
}

type Issue struct {
	Code string
	At   string
}

type ReviewResult struct {
	State      State
	Issues     []Issue
	Anchors    map[string]Anchor
	StaleBeats []string
}

type Anchor struct {
	corpus.Evidence
	Paragraph int
}

func DecodeProposal(raw []byte) (Proposal, error) {
	var p Proposal
	if len(raw) > 32_000 {
		return p, errors.New("结构提案过大")
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(&p); err != nil {
		return p, err
	}
	if err := d.Decode(new(json.RawMessage)); err != io.EOF {
		return p, errors.New("只接收一份结构提案")
	}
	return p, nil
}

func CheckEvidence(in Inputs, item Evidence) (Anchor, string) {
	source, exists := in.Sources[item.SourceID]
	if !exists {
		return Anchor{}, "source_not_selected"
	}
	if source.ProjectID != in.ProjectID {
		return Anchor{}, "source_outside_project"
	}
	if strings.TrimSpace(source.Revision) == "" || source.Stamp() != item.Revision {
		return Anchor{}, "source_changed"
	}
	if source.URL != "" && (source.Platform == "" || corpus.PlatformOf(source.URL) != source.Platform) {
		return Anchor{}, "platform_not_allowed"
	}
	if item.Role != Signal && item.Role != Pattern && item.Role != Fact {
		return Anchor{}, "unknown_evidence_role"
	}
	allowed := false
	for _, role := range source.Allowed {
		if role == item.Role {
			allowed = true
			break
		}
	}
	if !allowed {
		return Anchor{}, "evidence_role_mismatch"
	}
	if len(source.Text) > 21_000 || utf8.RuneCountInString(corpus.Normalize(item.Quote)) > 120 {
		return Anchor{}, "source_excerpt_too_long"
	}
	t, err := corpus.ParseTranscript(source.Text)
	if err != nil {
		return Anchor{}, "invalid_subtitle_source"
	}
	located := t.Locate(item.Quote)
	if located.Count == 0 {
		return Anchor{}, "quote_not_found"
	}
	if located.Count > 1 {
		return Anchor{}, "quote_is_ambiguous"
	}
	out := Anchor{Evidence: located}
	out.Paragraph = t.Paragraph(located.Match)
	return out, ""
}

// Validate stops at structure review. It has no write, model, or publish path.
func Validate(in Inputs, p Proposal) ReviewResult {
	out := ReviewResult{State: Review, Issues: []Issue{}, Anchors: map[string]Anchor{}}
	flag := func(code, at string) {
		out.Issues = append(out.Issues, Issue{Code: code, At: at})
	}
	if in.ProjectID == "" || corpus.Normalize(in.Intent) == "" {
		out.State = NeedIntent
		flag("one_focused_question", "")
		return out
	}
	if p.Snapshot != in.Snapshot() {
		out.State = NeedsRefresh
		flag("intent_or_rules_changed", "")
		return out
	}
	if len(p.RuleIDs) < 1 || len(p.RuleIDs) > 8 ||
		len(p.Evidence) > 24 || len(p.Observations) > 24 || len(p.Patterns) > 12 || len(p.Beats) < 2 || len(p.Beats) > 10 ||
		strings.TrimSpace(p.Reason) == "" || utf8.RuneCountInString(p.Reason) > 240 {
		out.State = Rejected
		flag("invalid_outline_shape", "")
		return out
	}

	rules := map[string]bool{}
	for _, id := range p.RuleIDs {
		if rules[id] || corpus.Normalize(in.Rules[id]) == "" {
			flag("unknown_or_repeated_rule", id)
		}
		rules[id] = true
	}
	accepted := map[string]Evidence{}
	seen := map[string]bool{}
	seenExcerpt := map[string]bool{}
	stale := map[string]bool{}
	for _, item := range p.Evidence {
		if item.ID == "" || seen[item.ID] {
			flag("invalid_evidence_id", item.ID)
			continue
		}
		seen[item.ID] = true
		anchor, issue := CheckEvidence(in, item)
		if issue == "source_changed" {
			stale[item.ID] = true
			continue
		}
		if issue != "" {
			flag(issue, item.ID)
			continue
		}
		sourceKey := "local:" + item.SourceID
		if src := in.Sources[item.SourceID]; src.URL != "" {
			sourceKey = corpus.Key(src.URL)
		}
		key := Seal(sourceKey, item.Role, anchor.Match)
		if seenExcerpt[key] {
			flag("duplicate_evidence", item.ID)
			continue
		}
		seenExcerpt[key] = true
		out.Anchors[item.ID] = anchor
		accepted[item.ID] = item
	}
	for _, o := range p.Observations {
		if !seen[o.EvidenceID] || corpus.Normalize(o.Reading) == "" || utf8.RuneCountInString(o.Reading) > 160 {
			flag("invalid_observation", o.EvidenceID)
		}
	}
	gaps := []Issue{}
	patterns := map[string]bool{}
	pendingPatterns := map[string]string{}
	stalePattern := map[string][]string{}
	for _, p := range p.Patterns {
		if p.ID == "" || patterns[p.ID] || corpus.Normalize(p.Function) == "" ||
			corpus.Normalize(p.When) == "" || utf8.RuneCountInString(p.Function) > 120 || utf8.RuneCountInString(p.When) > 120 ||
			len(p.AnchorIDs) == 0 {
			flag("invalid_pattern", p.ID)
			continue
		}
		if code := treatmentGap(p.Code); code != "" {
			pendingPatterns[p.ID] = code
		}
		for _, id := range p.AnchorIDs {
			if stale[id] {
				stalePattern[p.ID] = append(stalePattern[p.ID], id)
				continue
			}
			if a, ok := accepted[id]; !ok || a.Role != Pattern {
				flag("pattern_needs_reference_span", p.ID)
			}
		}
		patterns[p.ID] = true
	}

	prior := map[string]bool{}
	staleBeat := map[string]bool{}
	// Detached citations may still back advisory cards. Only citations used
	// by this outline (or its required signal) can hold confirmation.
	staleNeeded := map[string]bool{}
	hasSignal, usesPattern := false, false
	for _, item := range accepted {
		hasSignal = hasSignal || item.Role == Signal
	}
	for _, beat := range p.Beats {
		if beat.ID == "" || prior[beat.ID] || corpus.Normalize(beat.Purpose) == "" ||
			utf8.RuneCountInString(beat.Purpose) > 120 {
			flag("invalid_beat", beat.ID)
			continue
		}
		for _, dependency := range beat.DependsOn {
			if !prior[dependency] {
				flag("dependency_must_precede_beat", beat.ID)
			}
			if staleBeat[dependency] {
				staleBeat[beat.ID] = true
			}
		}
		if code := treatmentGap(beat.Code); code != "" {
			gaps = append(gaps, Issue{code, beat.ID})
		}
		if beat.PatternID != "" {
			if !patterns[beat.PatternID] {
				flag("unknown_pattern", beat.ID)
			} else {
				usesPattern = true
			}
			if code := pendingPatterns[beat.PatternID]; code != "" {
				gaps = append(gaps, Issue{code, beat.ID})
			}
			for _, id := range stalePattern[beat.PatternID] {
				staleBeat[beat.ID] = true
				staleNeeded[id] = true
			}
		}
		prior[beat.ID] = true
		facts, causal := false, false
		for _, id := range beat.EvidenceIDs {
			if stale[id] {
				staleBeat[beat.ID] = true
				staleNeeded[id] = true
				continue
			}
			if item, ok := accepted[id]; ok {
				if item.Role == Fact {
					facts = true
					causal = causal || in.Sources[item.SourceID].Causal
				}
			} else if !seen[id] {
				flag("unknown_evidence", beat.ID)
			}
		}
		if staleBeat[beat.ID] {
			out.StaleBeats = append(out.StaleBeats, beat.ID)
		}
		switch beat.Claim {
		case "":
		case "fact":
			if !facts {
				gaps = append(gaps, Issue{"own_fact_missing", beat.ID})
			}
		case "cause":
			if !causal {
				gaps = append(gaps, Issue{"causal_basis_missing", beat.ID})
			}
		default:
			flag("unknown_claim_kind", beat.ID)
		}
	}
	if !hasSignal {
		gaps = append(gaps, Issue{"topic_signal_missing", ""})
		for _, item := range p.Evidence {
			if item.Role == Signal && stale[item.ID] {
				staleNeeded[item.ID] = true
			}
		}
	}
	if !usesPattern {
		gaps = append(gaps, Issue{"reference_pattern_missing", ""})
	}
	if len(out.Issues) > 0 {
		out.State = Rejected
	} else if len(staleNeeded) > 0 {
		out.State = NeedsRefresh
		for _, item := range p.Evidence {
			if staleNeeded[item.ID] {
				flag("source_changed", item.ID)
			}
		}
	} else if len(gaps) > 0 {
		out.State = NeedEvidence
	}
	out.Issues = append(out.Issues, gaps...)
	return out
}
