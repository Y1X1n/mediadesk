package api

import (
	"database/sql"
	"errors"
	"strings"

	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/store"
)

func importBoardSource(tx *sql.Tx, opts map[string]any, current *directorBoardRecord, in directorBoardInputs) error {
	link, text := strings.TrimSpace(strField(opts, "sourceUrl")), strings.TrimSpace(strField(opts, "sourceText"))
	platform := corpus.PlatformOf(link)
	if platform == "" || len(link) > 2000 {
		return errors.New("请输入视频号、抖音、TikTok 或 X 的作品链接。")
	}
	if len(text) > 21_000 {
		return errors.New("字幕过长，请选 21 KB 以内的 SRT、VTT 或文本。")
	}
	if text != "" {
		if _, err := corpus.ParseTranscript(text); err != nil {
			return err
		}
	}
	title := boundedDirectorText(corpus.Normalize(strField(opts, "sourceName")), 120)
	if title == "" {
		title = "导入的参考作品"
	}
	key := corpus.Key(link)
	idx := -1
	for i, id := range current.Selected {
		for _, m := range in.materials {
			if m.ID == id && m.URL != "" && corpus.Key(m.URL) == key {
				idx = i
				break
			}
		}
		if idx >= 0 {
			break
		}
	}
	if idx < 0 && len(current.Selected) >= 8 {
		return errors.New("当前项目最多另选 8 条素材。")
	}
	if text == "" && idx >= 0 {
		return nil
	}
	id, err := store.ImportDirectorReference(tx, newUUID(), "director-link:"+key, platform, link, title, text)
	if errors.Is(err, sql.ErrNoRows) {
		return errors.New("这条导入素材已移出在用库，请先恢复再导入。")
	}
	if err != nil {
		return errors.New("保存素材失败，当前选择未改动。")
	}
	if idx >= 0 {
		current.Selected[idx] = "ref:" + id
	} else {
		current.Selected = append(current.Selected, "ref:"+id)
	}
	return nil
}
