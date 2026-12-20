package director

import (
	"fmt"
	"strings"
)

type ShootingSheet struct {
	Revision   string `json:"revision"`
	Script     string `json:"script"`
	Plan       string `json:"plan"`
	Unresolved int    `json:"unresolved"`
}

func BuildShootingSheet(title, script string, clips []Clip) ShootingSheet {
	sheet := ShootingSheet{Revision: Seal(title, script, clips), Script: script}
	var out strings.Builder
	fmt.Fprintf(&out, "%s\n", title)
	lines := SplitScript(script)
	placed := make(map[int][]Clip)
	var loose, unresolved []Clip
	for _, clip := range clips {
		if clip.Anchor == "" {
			loose = append(loose, clip)
			continue
		}
		if first := strings.Index(script, clip.Anchor); first >= 0 && first == strings.LastIndex(script, clip.Anchor) {
			if index := lineForAnchor(lines, clip.Anchor); index >= 0 {
				placed[index] = append(placed[index], clip)
				continue
			}
		}
		unresolved = append(unresolved, clip)
	}
	labels := map[string]string{"quote": "本人原话", "question": "待问", "picture": "画面"}
	writeClip := func(clip Clip) {
		fmt.Fprintf(&out, "　%s　%s\n", labels[clip.Kind], clip.Text)
		if clip.Source != "" {
			fmt.Fprintf(&out, "　出处　%s\n", clip.Source)
		}
	}
	for i, line := range lines {
		fmt.Fprintf(&out, "\n%02d　%s\n", i+1, line)
		for _, clip := range placed[i] {
			writeClip(clip)
		}
	}
	if len(loose) > 0 {
		out.WriteString("\n现场备忘\n")
		for _, clip := range loose {
			writeClip(clip)
		}
	}
	if len(unresolved) > 0 {
		out.WriteString("\n待核对的原段\n")
		for _, clip := range unresolved {
			fmt.Fprintf(&out, "　原段　%s\n", clip.Anchor)
			writeClip(clip)
		}
	}
	sheet.Plan = out.String()
	sheet.Unresolved = len(unresolved)
	return sheet
}

func lineForAnchor(lines []string, anchor string) int {
	for i, line := range lines {
		if strings.Contains(line, anchor) {
			return i
		}
	}
	return -1
}
