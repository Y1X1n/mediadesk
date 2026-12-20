package editorial

import (
	"slices"
	"strings"
)

func (t *Track) chooseMethods(in Input, sources []string) ([]Method, error) {
	if in.Methods != nil {
		return t.methods(in.Methods)
	}
	if in.FlowID != "A" {
		if topic := t.project(in.ProjectID); topic != nil {
			sources = topic.Sources
		} else if topic := t.findTopic(in.TopicID); topic != nil {
			sources = topic.Sources
		}
	}
	selected := []string{}
	for _, method := range t.Methods {
		if method.usable() && slices.ContainsFunc(method.Quotes, func(q Quote) bool {
			return slices.Contains(sources, q.ID) || slices.Contains(in.Works, q.ID) && in.FlowID == "D"
		}) {
			selected = append(selected, method.ID)
			if len(selected) == maxMethods {
				break
			}
		}
	}
	if len(selected) == 0 && in.FlowID != "A" {
		return t.methods(nil)
	}
	return t.methods(selected)
}

func methodAction(text, step string) string {
	var index int
	switch step {
	case "research", "topics":
		index = 0
	case "reference", "idea":
		index = 1
	case "outline":
		index = 2
	case "draft", "revise":
		index = 3
	default:
		return text
	}
	labels := [...]string{"选题　", "构思　", "分段　", "对稿　"}
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	if len(lines) != len(labels) {
		return text
	}
	for i, prefix := range labels {
		value, ok := strings.CutPrefix(lines[i], prefix)
		if !ok || clean(value) == "" {
			return text
		}
		lines[i] = value
	}
	return lines[index]
}

type MethodLayers struct {
	Creative string `json:"creative"`
	Verify   string `json:"verify,omitempty"`
}

func (m Method) layers() MethodLayers {
	layers := MethodLayers{Creative: m.Text, Verify: m.Avoid}
	if end := methodAction(m.Text, "draft"); end != m.Text {
		lines := strings.Split(strings.ReplaceAll(m.Text, "\r\n", "\n"), "\n")
		layers.Creative = strings.Join(lines[:3], "\n")
		layers.Verify = strings.TrimSpace(end + " " + m.Avoid)
	}
	return layers
}
func (r *Run) stepMethods(step string) []Method {
	out := methodBriefs(r.Methods)
	for i := range out {
		if r.Flow.Version >= 6 && (step == "draft" || step == "revise") {
			out[i].Text = out[i].layers().Creative
			out[i].Avoid = ""
		} else {
			out[i].Text = methodAction(out[i].Text, step)
		}
	}
	return out
}

func (r *Run) presentMethods() {
	if len(r.Methods) == 0 {
		return
	}
	for step, p := range r.Practice {
		if slices.Contains([]string{"listen", "match", "evidence", "judgment", "form", "audit"}, step) {
			continue
		}
		p.Applied = nil
		for _, m := range r.stepMethods(step) {
			p.Applied = append(p.Applied, Technique{ID: m.ID, Title: m.Title, Action: m.Text, Fit: m.Fit, Avoid: m.Avoid})
		}
		r.Practice[step] = p
	}
}
