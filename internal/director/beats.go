package director

import "slices"

type BeatAction struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

var beatActions = []BeatAction{{"move_up", "上移"}, {"move_down", "下移"}, {"remove_beat", "移除"}}

// EditBeat can't move a prerequisite after the beat referring to it or leave a broken link.
func EditBeat(p Proposal, id, action string) (Proposal, bool) {
	beats := slices.Clone(p.Beats)
	index := slices.IndexFunc(beats, func(b Beat) bool { return b.ID == id })
	if index < 0 {
		return p, false
	}
	switch action {
	case "move_up":
		if index == 0 {
			return p, false
		}
		beats[index], beats[index-1] = beats[index-1], beats[index]
	case "move_down":
		if index == len(beats)-1 {
			return p, false
		}
		beats[index], beats[index+1] = beats[index+1], beats[index]
	case "remove_beat":
		if len(beats) <= 2 {
			return p, false
		}
		beats = slices.Delete(beats, index, index+1)
	default:
		return p, false
	}
	seen := map[string]bool{}
	for _, b := range beats {
		for _, id := range b.DependsOn {
			if !seen[id] {
				return p, false
			}
		}
		seen[b.ID] = true
	}
	p.Beats = beats
	return p, true
}

func AvailableBeatActions(p Proposal, id string) []BeatAction {
	out := []BeatAction{}
	for _, a := range beatActions {
		if _, ok := EditBeat(p, id, a.ID); ok {
			out = append(out, a)
		}
	}
	return out
}

// ValidateStored keeps removed sources visibly stale. New analyses still use
// Validate on actual sources and cannot declare an absent one.
func ValidateStored(in Inputs, p Proposal) ReviewResult {
	if p.Policy != EvidencePolicy {
		return ReviewResult{State: NeedsRefresh, Issues: []Issue{{Code: "evidence_policy_changed"}}}
	}
	sources := make(map[string]Source, len(in.Sources))
	for id, s := range in.Sources {
		sources[id] = s
	}
	for _, e := range p.Evidence {
		if _, ok := sources[e.SourceID]; !ok {
			sources[e.SourceID] = Source{ProjectID: in.ProjectID}
		}
	}
	in.Sources = sources
	return Validate(in, p)
}
