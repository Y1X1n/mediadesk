package api

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image/png"
	"mediadesk-go/internal/store"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

func openCardDirectory(workspace string) (*os.Root, error) {
	root, err := os.OpenRoot(workspace)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	if err := root.Mkdir("cards", 0755); err != nil && !os.IsExist(err) {
		return nil, err
	}
	st, err := root.Lstat("cards")
	if err != nil || !st.IsDir() || st.Mode()&os.ModeSymlink != 0 {
		return nil, fmt.Errorf("工作区的 cards 必须是普通目录，不能是文件或链接")
	}
	// Rooted operations never follow a path outside the workspace.
	return root.OpenRoot("cards")
}

func (s *Server) handleCardsExportPng(w http.ResponseWriter, args []json.RawMessage) {
	if s.Collector == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "卡片导出服务未初始化。")
		return
	}
	obj := argObject(args, 0)
	id := strField(obj, "id")
	if id == "" {
		id = argString(args, 0)
	}
	deck, err := s.getDeck(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "贴图作品不存在。")
		return
	}
	if !s.checkCardRevision(w, obj, deck) {
		return
	}
	if len(deck.Slides) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "贴图作品没有卡片，无法导出。")
		return
	}
	root, err := openCardDirectory(s.Store.WorkspaceRoot)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	defer root.Close()
	token := newUUID()
	stage := ".render-" + token
	if err = root.Mkdir(stage, 0700); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	defer root.RemoveAll(stage)
	folder := fmt.Sprintf("%s_%s_%s", timestampName(), sanitizeSegment(deck.Title, "cards"), token[:12])
	rel := "cards/" + folder
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	renderer, err := s.Collector.NewCardRenderer(ctx)
	if err != nil {
		s.writeErr(w, "ERR_IO", fmt.Sprintf("无法启动贴图渲染：%v", err))
		return
	}
	defer renderer.Close()
	theme := cardThemeByID(deck.ThemeID)
	files := []string{}
	widths, heights := []int{}, []int{}
	useZip := boolFieldDefault(obj, "downloadZip", false)
	var buf bytes.Buffer
	var archive *zip.Writer
	if useZip {
		archive = zip.NewWriter(&buf)
	}
	var legacy []int
	for i, slide := range deck.Slides {
		page := renderSlideDocument(slide, theme, len(deck.Slides))
		data, err := renderer.Capture(ctx, page, 540, 720, 2)
		if err != nil {
			s.writeErr(w, "ERR_IO", fmt.Sprintf("第 %d 张导出失败：%v", i+1, err))
			return
		}
		cfg, err := png.DecodeConfig(bytes.NewReader(data))
		if err != nil || cfg.Width != 1080 || cfg.Height != 1440 {
			s.writeErr(w, "ERR_IO", fmt.Sprintf("第 %d 张 PNG 尺寸异常，请重试。", i+1))
			return
		}
		name := fmt.Sprintf("slide-%02d.png", i+1)
		if err := root.WriteFile(filepath.Join(stage, name), data, 0644); err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		if useZip {
			entry, err := archive.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Store})
			if err == nil {
				_, err = entry.Write(data)
			}
			if err != nil {
				s.writeErr(w, "ERR_IO", err.Error())
				return
			}
		} else {
			// Older local callers expect an array of bytes instead of a ZIP.
			for _, b := range data {
				legacy = append(legacy, int(b))
			}
		}
		files = append(files, name)
		widths = append(widths, cfg.Width)
		heights = append(heights, cfg.Height)
	}
	if useZip {
		if err := archive.Close(); err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
	}
	if err := root.Rename(stage, folder); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	// A changed deck must not inherit a previous revision's output during a render.
	result, err := s.Store.DB.Exec(`UPDATE card_decks SET export_dir_rel_path=?,updated_at=? WHERE `+cardVersionMatch,
		rel, store.NowISO(), deck.ID, deck.Title, deck.ThemeID, deck.PublishStatus, deck.rawSlides)
	if err != nil {
		_ = root.RemoveAll(folder)
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		_ = root.RemoveAll(folder)
		s.cardConflict(w)
		return
	}
	response := map[string]any{"dirRelPath": rel, "absoluteDir": filepath.Join(s.Store.WorkspaceRoot, "cards", folder), "files": files, "widths": widths, "heights": heights}
	if useZip {
		response["zipData"] = buf.Bytes()
	} else {
		response["pngBytes"] = legacy
	}
	writeOK(w, response)
}
