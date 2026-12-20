package api

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/director"
)

const (
	ruleAudience  = "kawakami-2018.audience-moment"
	ruleQuestion  = "kawakami-2018.question-payoff"
	ruleReference = "kawakami-2018.reference-function"
	ruleProof     = "kawakami-2018.observable-proof"
)

func reviewLegacyOutline(in directorBoardInputs) director.Proposal {
	p := director.Proposal{Snapshot: in.Snapshot(), Policy: director.EvidencePolicy, Reason: "沿同一个项目问题组织可回查的材料，按现有证据决定哪些段落可以确认。",
		RuleIDs: []string{ruleAudience, ruleQuestion}, Evidence: []director.Evidence{}, Beats: []director.Beat{}}
	used := map[string]string{}
	addEvidence := func(key, quote string, role director.EvidenceRole) string {
		src, ok := in.Sources[key]
		quote = corpus.Normalize(quote)
		if !ok || utf8.RuneCountInString(quote) < 6 || utf8.RuneCountInString(quote) > 120 {
			return ""
		}
		identity := director.Seal(key, quote, role)
		if id := used[identity]; id != "" {
			return id
		}
		id := fmt.Sprintf("e-%d", len(p.Evidence)+1)
		item := director.Evidence{ID: id, Role: role, SourceID: key, Revision: src.Stamp(), Quote: quote}
		if _, issue := director.CheckEvidence(in.Inputs, item); issue != "" {
			return ""
		}
		p.Evidence = append(p.Evidence, item)
		used[identity] = id
		return id
	}
	first := director.Beat{ID: "question", Purpose: "聚焦项目要回答的问题和相关情境"}
	if e := addEvidence("signal", boundedDirectorText(in.Sources["signal"].Text, 120), director.Signal); e != "" {
		first.EvidenceIDs = []string{e}
	}
	p.Beats = append(p.Beats, first)
	last := first.ID
	if in.doc.structureReady() {
		moves := map[string]bool{}
		for _, b := range in.doc.Beats {
			key := in.referenceIDs[corpus.Key(b.URL)]
			move := boundedDirectorText(corpus.Normalize(b.Move), 120)
			if key == "" || move == "" || moves[move] {
				continue
			}
			id := addEvidence(key, b.Quote, director.Pattern)
			if id == "" {
				continue
			}
			moves[move] = true
			pattern := fmt.Sprintf("pattern-%d", len(p.Patterns)+1)
			p.Patterns = append(p.Patterns, director.PatternCard{ID: pattern, Function: "参考已定位的文字表达",
				When: "已重新选用对应作品，且历史原句与当前正文一致", AnchorIDs: []string{id}})
			k := fmt.Sprintf("strategy-%d", len(p.Patterns))
			p.Beats = append(p.Beats, director.Beat{ID: k, Purpose: "按本项目目标组织可比较的文字片段", PatternID: pattern, DependsOn: []string{last}, EvidenceIDs: []string{id}})
			last = k
		}
	}
	if len(p.Patterns) > 0 {
		p.RuleIDs = append(p.RuleIDs, ruleReference)
	}
	proof := director.Beat{ID: "proof", Purpose: "引用本项目的记录，同时保留不适用的条件", Claim: "fact", DependsOn: []string{last}}
	for _, key := range in.factIDs {
		if id := addEvidence(key, in.Sources[key].Text, director.Fact); id != "" {
			proof.EvidenceIDs = append(proof.EvidenceIDs, id)
		}
	}
	p.RuleIDs = append(p.RuleIDs, ruleProof)
	p.Beats = append(p.Beats, proof, director.Beat{ID: "return", Purpose: "回到开头的问题，区分能回答的部分与待证项", DependsOn: []string{proof.ID}})
	return p
}

type directorBoardEvidence struct {
	Role      director.EvidenceRole `json:"-"`
	Title     string                `json:"title"`
	Label     string                `json:"label"`
	Quote     string                `json:"quote"`
	StartMS   *int64                `json:"startMs,omitempty"`
	EndMS     *int64                `json:"endMs,omitempty"`
	Paragraph int                   `json:"paragraph,omitempty"`
	URL       string                `json:"url,omitempty"`
}
type directorBoardBeat struct {
	ID              string                  `json:"id"`
	Title           string                  `json:"title"`
	Status          string                  `json:"status"`
	Evidence        []directorBoardEvidence `json:"evidence"`
	PatternEvidence []directorBoardEvidence `json:"patternEvidence,omitempty"`
	Actions         []director.BeatAction   `json:"actions,omitempty"`
}

func directorBoardBeats(in directorBoardInputs, p director.Proposal, checked director.ReviewResult) []directorBoardBeat {
	source := make(map[string]directorBoardMaterial, len(in.materials))
	for _, m := range in.materials {
		source[m.ID] = m
	}
	byID := make(map[string]director.Evidence, len(p.Evidence))
	for _, e := range p.Evidence {
		byID[e.ID] = e
	}
	patterns := make(map[string][]string, len(p.Patterns))
	for _, pattern := range p.Patterns {
		patterns[pattern.ID] = pattern.AnchorIDs
	}
	gaps := map[string]bool{}
	for _, i := range checked.Issues {
		if strings.HasSuffix(i.Code, "_missing") && i.At != "" {
			gaps[i.At] = true
		}
	}
	stale := map[string]bool{}
	for _, id := range checked.StaleBeats {
		stale[id] = true
	}
	beats := make([]directorBoardBeat, 0, len(p.Beats))
	for _, b := range p.Beats {
		out := directorBoardBeat{ID: b.ID, Title: b.Purpose, Status: "待审", Evidence: []directorBoardEvidence{}}
		switch {
		case stale[b.ID]:
			out.Status = "材料已变化"
		case gaps[b.ID]:
			out.Status = "待补证据"
		}
		// A pattern may cite a source without making it a direct claim of the beat.
		seen := make(map[string]bool)
		resolve := func(ids []string, dst *[]directorBoardEvidence) {
			for _, id := range ids {
				if a, ok := checked.Anchors[id]; ok && !seen[id] {
					seen[id] = true
					citation := newDirectorBoardEvidence(source[byID[id].SourceID], a)
					citation.Role = byID[id].Role
					*dst = append(*dst, citation)
				}
			}
		}
		resolve(b.EvidenceIDs, &out.Evidence)
		resolve(patterns[b.PatternID], &out.PatternEvidence)
		beats = append(beats, out)
	}
	return beats
}

func newDirectorBoardEvidence(meta directorBoardMaterial, a director.Anchor) directorBoardEvidence {
	return directorBoardEvidence{Title: meta.Title, Label: meta.Label, Quote: a.Match, URL: meta.URL, StartMS: a.StartMS, EndMS: a.EndMS, Paragraph: a.Paragraph}
}
