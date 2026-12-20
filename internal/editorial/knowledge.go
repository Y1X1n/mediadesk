package editorial

import (
	"encoding/json"
	"errors"
	"slices"

	"mediadesk-go/internal/workflow"
)

const bookVersion = 2
const maxMethods = 3

type Guide struct {
	ID      string `json:"id"`
	Book    string `json:"book"`
	Chapter int    `json:"chapter"`
	Number  string `json:"number"`
	Version int    `json:"version"`
	Title   string `json:"title"`
	Advice  string `json:"advice"`
	Check   string `json:"check"`
}
type Page struct {
	Guide
	Stage   string `json:"stage"`
	Example string `json:"example"`
}
type Catalog struct {
	Patterns    []Method            `json:"patterns"`
	Schema      int                 `json:"schema,omitempty"`
	Author      string              `json:"author,omitempty"`
	Series      string              `json:"series,omitempty"`
	Example     json.RawMessage     `json:"example,omitempty"`
	Foundation  Foundation          `json:"foundation"`
	Title       string              `json:"title"`
	Edition     string              `json:"edition"`
	Pages       []Page              `json:"pages"`
	Defaults    map[string][]string `json:"defaults"`
	MethodLimit int                 `json:"methodLimit"`
	PageLimit   int                 `json:"pageLimit"`
}

var catalog = publicCatalog()

func readingDefaults() map[string][]string {
	return map[string][]string{
		"research":  {"copy-55", "copy-62"},
		"topics":    {"copy-01", "copy-65"},
		"analysis":  {"copy-21", "copy-75"},
		"method":    {"copy-64", "copy-43"},
		"reference": {"copy-50", "copy-55"},
		"idea":      {"copy-03", "copy-64"},
		"outline":   {"copy-10", "copy-76"},
		"draft":     {"copy-02", "copy-77"},
		"revise":    {"copy-23", "copy-58"},
	}
}

// Freeze only the selected guidance. Exercises stay in the local reader.
func (t *Track) snapshotGuides(flow workflow.Flow, in Input) (map[string][]Guide, error) {
	catalog := t.knowledge()
	disabled := t.BookOff
	if in.BookOff != nil {
		disabled = *in.BookOff
	}
	for key := range in.Guides {
		if !slices.ContainsFunc(flow.Steps, func(s workflow.Step) bool { return s.ID == key }) {
			return nil, errors.New("所选方法不属于本次流程")
		}
	}
	result := map[string][]Guide{}
	if disabled {
		return result, nil
	}
	for _, s := range flow.Steps {
		ids, ok := in.Guides[s.ID]
		if !ok {
			ids = catalog.Defaults[s.ID]
			if in.Brief != nil {
				if a := catalog.Foundation.approach(in.Brief.Approach); a != nil && len(a.Reading[s.ID]) > 0 {
					ids = a.Reading[s.ID]
				}
			}
		}
		if len(ids) > catalog.PageLimit {
			return nil, errors.New("每步最多参考两条书中方法")
		}
		for i, key := range ids {
			index := slices.IndexFunc(catalog.Pages, func(p Page) bool { return p.ID == key })
			if index < 0 || slices.Contains(ids[:i], key) {
				return nil, errors.New("书中方法不存在或重复")
			}
			result[s.ID] = append(result[s.ID], catalog.Pages[index].Guide)
		}
	}
	return result, nil
}
