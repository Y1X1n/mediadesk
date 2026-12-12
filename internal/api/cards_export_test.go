package api

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"fmt"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCardsDraftAndStaleWindow(t *testing.T) {
	h, workspace := newTestServer(t)
	d := mustData(t, call(t, h, "cards.create", map[string]any{"title": "合成初稿"}))
	stale := map[string]any{"id": d["id"], "expectedRevision": d["revision"], "themeId": "ink_tech",
		"slides": []map[string]any{{"index": 8, "kind": "cover", "heading": "预览 <草稿>", "bullets": []string{"封面要点"}}}}
	html := mustData(t, call(t, h, "cards.preview", stale))["html"].(string)
	if !strings.Contains(html, "封面要点") || !strings.Contains(html, "&lt;草稿&gt;") || !strings.Contains(html, "#1E293B") || !strings.Contains(html, "img-src data:") {
		t.Fatal("draft preview, escaping, theme, or content policy incorrect")
	}
	if after := mustData(t, call(t, h, "cards.get", d["id"])); after["revision"] != d["revision"] {
		t.Fatal("preview persisted draft")
	}
	current := mustData(t, call(t, h, "cards.update", map[string]any{"id": d["id"], "expectedRevision": d["revision"], "title": "另一窗口已保存"}))
	if current["revision"] == d["revision"] {
		t.Fatal("revision did not change")
	}
	for _, m := range []string{"cards.update", "cards.exportPng", "cards.exportMarkdown", "cards.delete"} {
		e := call(t, h, m, stale)
		if e.OK || e.Error == nil || e.Error.Code != "ERR_CONFLICT" {
			t.Fatalf("%s accepted stale input: %+v", m, e.Error)
		}
	}
	if _, err := os.Stat(filepath.Join(workspace, "cards")); !os.IsNotExist(err) {
		t.Fatal("stale export created output")
	}
	final := mustData(t, call(t, h, "cards.get", d["id"]))
	if final["title"] != "另一窗口已保存" || final["revision"] != current["revision"] {
		t.Fatal("another window's save was changed")
	}
}

func TestCardsExportPathIsDirectory(t *testing.T) {
	ws := t.TempDir()
	marker := filepath.Join(ws, "cards")
	if err := os.WriteFile(marker, []byte("unchanged"), 0600); err != nil {
		t.Fatal(err)
	}
	if root, err := openCardDirectory(ws); err == nil {
		root.Close()
		t.Fatal("output must not overwrite a file")
	}
	if body, err := os.ReadFile(marker); err != nil || string(body) != "unchanged" {
		t.Fatal("marker was changed")
	}
}

func TestCardsExportPackageAndFailedRetry(t *testing.T) {
	if FindChromeForTest() == "" {
		t.Skip("Chrome unavailable")
	}
	h, ws := newTestServer(t)
	initial := []map[string]any{{"heading": "一", "bullets": []string{"要点"}}, {"heading": "二"}}
	d := mustData(t, call(t, h, "cards.create", map[string]any{"title": "../../临时:作品*", "slides": initial}))
	request := map[string]any{"id": d["id"], "expectedRevision": d["revision"], "downloadZip": true}
	first := mustData(t, call(t, h, "cards.exportPng", request))
	folder := first["absoluteDir"].(string)
	if filepath.Dir(folder) != filepath.Join(ws, "cards") {
		t.Fatal("output outside cards")
	}
	raw, err := base64.StdEncoding.DecodeString(first["zipData"].(string))
	if err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil || len(z.File) != 2 {
		t.Fatal("missing PNG entries", err)
	}
	for i, f := range z.File {
		if f.Name != fmt.Sprintf("slide-%02d.png", i+1) {
			t.Fatalf("unexpected name %q", f.Name)
		}
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		item, err := io.ReadAll(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
		disk, err := os.ReadFile(filepath.Join(folder, f.Name))
		if err != nil || !bytes.Equal(disk, item) {
			t.Fatal("ZIP and workspace disagree")
		}
		img, err := png.Decode(bytes.NewReader(item))
		if err != nil {
			t.Fatal(err)
		}
		if img.Bounds().Dx() != 1080 || img.Bounds().Dy() != 1440 {
			t.Fatal("wrong export size")
		}
	}
	initial[1]["body"] = strings.Repeat("过长内容", 1000)
	request["slides"] = initial
	newer := mustData(t, call(t, h, "cards.update", request))
	request["expectedRevision"] = newer["revision"]
	fail := call(t, h, "cards.exportPng", request)
	if fail.OK || fail.Error == nil || !strings.Contains(fail.Error.Message, "第 2 张") {
		t.Fatalf("expected overflow on second page: %+v", fail.Error)
	}
	items, err := os.ReadDir(filepath.Join(ws, "cards"))
	if err != nil || len(items) != 1 || items[0].Name() != filepath.Base(folder) {
		t.Fatal("partial package left behind or previous one overwritten")
	}
	if after := mustData(t, call(t, h, "cards.get", d["id"])); after["exportDirRelPath"] != first["dirRelPath"] {
		t.Fatal("failed export replaced previous output")
	}
	initial[1]["body"] = "精简后重试"
	request["expectedRevision"] = mustData(t, call(t, h, "cards.update", request))["revision"]
	retry := mustData(t, call(t, h, "cards.exportPng", request))
	if retry["absoluteDir"] == folder {
		t.Fatal("retry overwrote the last successful package")
	}
}
