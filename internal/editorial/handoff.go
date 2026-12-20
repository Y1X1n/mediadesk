package editorial

import (
	"mediadesk-go/internal/workflow"
	"slices"
)

func (s *Service) sharedMethods(t *Track) error {
	if t.shared != nil || s.DB == nil {
		return nil
	}
	rows, err := s.DB.Query(`SELECT m.value->>'id', m.value->>'title',m.value->>'text',
    coalesce(m.value->>'fit',''),coalesce(m.value->>'avoid',''), m.value->>'version'
    FROM editorial_tracks tr,json_each(tr.data,'$.methods') m
    WHERE tr.id<>? AND m.value->>'enabled'=1 AND m.value->>'review'='accepted'
    ORDER BY tr.id, m.key`, t.Profile.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	seen := map[string]bool{}
	for _, m := range t.Methods {
		seen[canonical(m.Title)] = true
		seen[m.FromMethod] = true
	}
	t.shared = []Method{}
	for rows.Next() {
		m := Method{Enabled: true, Review: "accepted", Quotes: []Quote{}}
		if err = rows.Scan(&m.ID, &m.Title, &m.Text, &m.Fit, &m.Avoid, &m.Version); err != nil {
			return err
		}
		if seen[m.ID] || seen[canonical(m.Title)] {
			continue
		}
		seen[canonical(m.Title)] = true
		t.shared = append(t.shared, m)
	}
	return rows.Err()
}
func (t *Track) matchPool(shared, patterns bool) []Method {
	methods := slices.Clip(t.Methods)
	if shared {
		methods = append(methods, t.shared...)
	}
	if patterns {
		methods = append(methods, t.knowledge().Patterns...)
	}
	return methods
}

// Preserve manual decisions as context, never as already validated AI output.
func (t *Track) handoff(r *Run, in Input) error {
	if r.Executor == "human" || r.Reviewer != "" || !slices.Contains([]string{"C", "D", "E"}, r.Flow.ID) {
		return nil
	}
	f, ok := workflow.Lookup(r.Flow.ID)
	if !ok {
		return conflict
	}
	r.Flow = f
	r.Index = 0
	r.StepID = f.Steps[0].ID
	r.ManualNotes = r.Outputs
	r.Outputs = map[string]Output{}
	if r.Commission == nil {
		r.Commission = &Commission{}
	}
	r.planPractice()
	if len(r.Methods) == 0 {
		auto := true
		in.AutoMatch = &auto
		in.Methods = nil
		in.Guides = map[string][]string{}
		for step, guides := range r.Guides {
			if len(guides) > 0 {
				in.Guides[step] = []string{}
			}
		}
		if err := t.prepareMatch(r, in); err != nil {
			return err
		}
	}
	return r.planProduction(in)
}
