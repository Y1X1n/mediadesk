package director

import (
	"errors"
	"slices"
	"strings"
	"unicode/utf8"
)

type Clip struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Source string `json:"source"`
	Text   string `json:"text"`
	Anchor string `json:"anchor,omitempty"`
}

func EditNotebook(items []Clip, op string, clip Clip, id string) ([]Clip, error) {
	fail := func(msg string) ([]Clip, error) { return items, errors.New(msg) }
	index := slices.IndexFunc(items, func(row Clip) bool { return row.ID == clip.ID })
	if clip.ID != "" && index < 0 {
		return fail("这条笔记已移除，请重新载入。")
	}
	next := slices.Clone(items)
	switch op {
	case "delete_clip", "earlier_clip", "later_clip":
		if index < 0 {
			return fail("请选择当前项目的笔记。")
		}
		if op == "delete_clip" {
			if len(next) == 1 {
				return nil, nil
			}
			return slices.Delete(next, index, index+1), nil
		}
		pos := index - 1
		if op == "later_clip" {
			pos = index + 1
		}
		if pos < 0 || pos >= len(items) {
			return fail("不能再移动了。")
		}
		next[index], next[pos] = next[pos], next[index]
		return next, nil
	case "save_clip":
		clip.Text = strings.TrimSpace(clip.Text)
		clip.Source = strings.TrimSpace(clip.Source)
		clip.Anchor = strings.TrimSpace(clip.Anchor)
		if clip.Kind != "quote" && clip.Kind != "picture" && clip.Kind != "question" {
			return fail("请选择原话、画面或待问问题。")
		}
		if clip.Text == "" || utf8.RuneCountInString(clip.Text) > 6000 {
			return fail("每条笔记请填 1 至 6000 字。")
		}
		if clip.Kind == "quote" && clip.Source == "" {
			return fail("请写下说话人或原始出处。")
		}
		if utf8.RuneCountInString(clip.Source) > 160 || utf8.RuneCountInString(clip.Anchor) > 300 {
			return fail("出处或关联文字过长。")
		}
		if index >= 0 {
			next[index] = clip
			return next, nil
		}
		if len(items) >= 80 {
			return fail("当前项目最多保留 80 条笔记。")
		}
		clip.ID = id
		return append(next, clip), nil
	}
	return fail("无效的笔记操作。")
}
