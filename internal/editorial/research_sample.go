package editorial

import (
	"slices"
)

func (r *Run) prioritize(items []Source, focus []string) error {
	sources := materialMap(items)
	snapshot := map[string]Source{}
	counts := map[string]int{}
	ids := []string{}
	hashes := map[string]string{}
	for _, key := range append(slices.Clone(focus), r.Sources...) {
		m, ok := sources[key]
		if old, exists := r.Snapshot[key]; exists {
			if !ok || old.Title != m.Title || old.Text != m.Text || old.AccountID != m.AccountID || old.URL != m.URL {
				return invalid("选材范围或原文有变，请重新发起研究")
			}
			m, ok = old, true
		}
		if !ok {
			return invalid("研究材料已失效，或超出当前账号、时段和关键词范围")
		}
		if old, exists := r.Hashes[key]; exists && old != hash(m) {
			return invalid("原始材料已变化，请重新发起研究")
		}
		if _, dup := hashes[key]; dup || m.Kind != "popular" && counts[m.Kind] >= 15 {
			continue
		}
		snapshot[key] = m
		hashes[key] = hash(m)
		ids = append(ids, key)
		counts[m.Kind]++
	}
	r.Sources, r.Hashes, r.Snapshot = ids, hashes, snapshot
	return nil
}

func balancedSources(all []Source, kind string) []Source {
	if kind == "popular" {
		var selected []Source
		for _, m := range all {
			if m.Kind == kind {
				selected = append(selected, m)
			}
		}
		return selected
	}
	groups := map[string][]Source{}
	order := []string{}
	for _, m := range all {
		if m.Kind != kind {
			continue
		}
		key := m.AccountID
		if _, ok := groups[key]; !ok {
			order = append(order, key)
		}
		groups[key] = append(groups[key], m)
	}
	var out []Source
	for at := 0; len(out) < 15; at++ {
		before := len(out)
		for _, key := range order {
			if group := groups[key]; at < len(group) && len(out) < 15 {
				out = append(out, group[at])
			}
		}
		if len(out) == before {
			break
		}
	}
	return out
}
