package director

import (
	_ "embed"
	"encoding/json"
	"errors"
	"strings"
	"sync"
)

//go:embed rules/kawakami-catch-copy-zh-2018.json
var RulePackBytes []byte

type RuleCard struct {
	ID       string   `json:"id"`
	Version  int      `json:"version"`
	Name     string   `json:"name"`
	Phase    string   `json:"phase"`
	Action   string   `json:"structure_action"`
	When     string   `json:"applies_when"`
	Skip     string   `json:"skip_when"`
	Check    string   `json:"review_check"`
	Missing  string   `json:"on_missing"`
	Evidence []string `json:"required_evidence"`
	Origin   []struct {
		Chapter    int   `json:"chapter"`
		Techniques []int `json:"techniques"`
	} `json:"origin"`
}

type RulePack struct {
	ID       string `json:"id"`
	Revision int    `json:"revision"`
	Scope    string `json:"scope"`
	Source   struct {
		Title  string `json:"title"`
		Author string `json:"author"`
	} `json:"source"`
	Rules []RuleCard `json:"rules"`
}

var Rules = sync.OnceValues(func() (RulePack, error) {
	var p RulePack
	if err := json.Unmarshal(RulePackBytes, &p); err != nil {
		return p, err
	}
	if p.Scope != "outline_only" || p.ID == "" || p.Revision < 1 || len(p.Rules) == 0 || strings.TrimSpace(p.Source.Title) == "" {
		return p, errors.New("编导规则包不可用")
	}
	seen := map[string]bool{}
	for _, rule := range p.Rules {
		if rule.ID == "" || seen[rule.ID] || rule.Version < 1 || rule.Name == "" ||
			rule.Action == "" || rule.When == "" || rule.Skip == "" || rule.Check == "" ||
			rule.Missing == "" || len(rule.Evidence) == 0 || len(rule.Origin) == 0 {
			return p, errors.New("编导规则缺少条件、证据或出处")
		}
		switch rule.Phase {
		case "selection", "structure", "evidence", "review":
		default:
			return p, errors.New("编导规则超出结构流程")
		}
		seen[rule.ID] = true
	}
	return p, nil
})

func (p RulePack) Versions() map[string]string {
	out := make(map[string]string, len(p.Rules))
	for _, rule := range p.Rules {
		out[rule.ID] = Seal(p.ID, p.Revision, rule)
	}
	return out
}
