package editorial

import (
	"maps"
	"slices"
	"strings"
)

func commentID(id string) bool             { return strings.HasPrefix(id, "comment:") }
func stripComments(keys []string) []string { return slices.DeleteFunc(slices.Clone(keys), commentID) }
func activeCommission(c *Commission) *Commission {
	if c == nil {
		return nil
	}
	copy := *c
	copy.Findings = slices.DeleteFunc(slices.Clone(c.Findings), func(f Finding) bool { return commentID(f.ID) })
	return &copy
}
func activeOutputs(raw map[string]Output) map[string]Output {
	out := maps.Clone(raw)
	for k, o := range out {
		o.Findings = slices.DeleteFunc(slices.Clone(o.Findings), func(f Finding) bool { return commentID(f.ID) })
		o.Quotes = slices.DeleteFunc(slices.Clone(o.Quotes), func(q Quote) bool { return commentID(q.ID) })
		o.Parts = slices.Clone(o.Parts)
		for j := range o.Parts {
			o.Parts[j].Sources = stripComments(o.Parts[j].Sources)
		}
		out[k] = o
	}
	return out
}

func (s *Service) evidence(t *Track, r *Run) (map[string]Source, []ResearchAccount) {
	report := r
	if r.ParentID != "" {
		report = t.findRun(r.ParentID)
	}
	if report != nil && report.Snapshot != nil {
		lookup := materialMap(t.Materials)
		for _, id := range r.Sources {
			if m, ok := report.Snapshot[id]; ok && !slices.Contains(r.Works, id) {
				lookup[id] = m
			}
		}
		return lookup, report.Baselines
	}
	if len(r.Sources) == 0 {
		return materialMap(t.Materials), nil
	}
	items, _, board := s.research(t)
	return materialMap(includeChosen(append(items, t.Materials...), board, r.Sources)), board.Accounts
}
