package api

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func createProjectViaAPI(t *testing.T, handler http.Handler, title string) map[string]any {
	t.Helper()
	env := call(t, handler, "projects.create", map[string]any{"title": title})
	return mustData(t, env)
}

func TestPublishRenderExportAndRecords(t *testing.T) {
	handler, workspace := newTestServer(t)
	project := createProjectViaAPI(t, handler, "发布测试项目")
	projectID, _ := project["id"].(string)
	folderRel, _ := project["folderRelPath"].(string)

	env := call(t, handler, "script.save", projectID, map[string]any{
		"content": "# 我的标题\n\n这是正文 **加粗** 内容。\n\n- 要点一\n- 要点二\n",
	})
	_ = mustData(t, env)

	// wechat config save + masked info
	env = call(t, handler, "settings.saveWechatConfig", map[string]any{
		"appId": "wx1234567890abcdef", "appSecret": "super-secret-value",
	})
	info := mustData(t, env)
	if info["secretConfigured"] != true {
		t.Fatalf("wechat secret not configured: %v", info)
	}
	if strings.Contains(fmt.Sprint(info), "super-secret-value") {
		t.Fatal("secret leaked in wechatInfo response")
	}

	// render
	env = call(t, handler, "publish.render", map[string]any{"projectId": projectID, "themeId": "ink"})
	rendered := mustData(t, env)
	htmlText, _ := rendered["html"].(string)
	if !strings.Contains(htmlText, "我的标题") || !strings.Contains(htmlText, "<strong>加粗</strong>") {
		t.Fatalf("render html missing content: %s", htmlText[:300])
	}
	if !strings.Contains(htmlText, "#1e3a5f") {
		t.Fatal("render missing theme accent color")
	}

	// exportHtml zip contains index.html
	env = call(t, handler, "publish.exportHtml", map[string]any{"projectId": projectID, "themeId": "ink"})
	exported := mustData(t, env)
	zipRel, _ := exported["zipRelPath"].(string)
	zipPath := filepath.Join(workspace, "projects", filepath.FromSlash(folderRel), filepath.FromSlash(zipRel))
	reader, err := zip.OpenReader(zipPath)
	if err != nil {
		t.Fatalf("open export zip: %v (%s)", err, zipPath)
	}
	defer reader.Close()
	found := false
	for _, f := range reader.File {
		if f.Name == "index.html" {
			found = true
		}
	}
	if !found {
		t.Fatal("zip missing index.html")
	}

	// exportPlatform pack + record
	env = call(t, handler, "publish.exportPlatform", map[string]any{"projectId": projectID, "platform": "douyin"})
	pack := mustData(t, env)
	if pack["recordId"] == nil || pack["manifest"] == nil {
		t.Fatalf("export pack incomplete: %v", pack)
	}
	packDir := filepath.Join(workspace, "projects", filepath.FromSlash(folderRel), filepath.FromSlash(pack["exportRelPath"].(string)))
	if _, err := os.Stat(filepath.Join(packDir, "manifest.json")); err != nil {
		t.Fatalf("manifest missing: %v", err)
	}

	// records CRUD + confirm
	env = call(t, handler, "publish.createRecord", map[string]any{
		"projectId": projectID, "platform": "douyin", "status": "exported",
	})
	record := mustData(t, env)
	recordID, _ := record["id"].(string)
	env = call(t, handler, "publish.confirm", map[string]any{
		"id": recordID, "publishedUrl": "https://www.douyin.com/video/123",
		"metrics": map[string]any{"views": float64(1000)},
	})
	confirmed := mustData(t, env)
	if confirmed["status"] != "published" {
		t.Fatalf("confirm status = %v", confirmed["status"])
	}
}

func TestCardsLifecycleAndPngExport(t *testing.T) {
	handler, workspace := newTestServer(t)
	project := createProjectViaAPI(t, handler, "卡片项目")
	projectID, _ := project["id"].(string)

	env := call(t, handler, "cards.create", map[string]any{
		"title": "测试贴图", "projectId": projectID, "themeId": "editorial_paper",
		"slides": []map[string]any{
			{"kind": "cover", "kicker": "COVER", "heading": "主标题", "body": "副标题正文", "bullets": []any{}, "highlightBox": "", "footnote": ""},
			{"kind": "step", "kicker": "步骤", "heading": "第一步", "body": "", "bullets": []any{"要点甲", "要点乙"}, "highlightBox": "重点提示", "footnote": "页脚"},
		},
	})
	deck := mustData(t, env)
	deckID, _ := deck["id"].(string)
	if deckID == "" {
		t.Fatalf("deck missing id: %v", deck)
	}
	env = call(t, handler, "cards.preview", map[string]any{"id": deckID})
	preview := mustData(t, env)
	htmlText, _ := preview["html"].(string)
	if !strings.Contains(htmlText, "主标题") || !strings.Contains(htmlText, "要点甲") {
		t.Fatal("preview html missing slide content")
	}
	env = call(t, handler, "cards.exportMarkdown", map[string]any{"id": deckID})
	md := mustData(t, env)
	if mdText, _ := md["markdown"].(string); !strings.Contains(mdText, "## P01 主标题") {
		t.Fatalf("markdown export wrong: %v", mdText)
	}

	if FindChromeForTest() == "" {
		t.Skip("Google Chrome not available, skip PNG export")
	}
	env = call(t, handler, "cards.exportPng", map[string]any{"id": deckID})
	if !env.OK {
		t.Fatalf("exportPng: %+v", env.Error)
	}
	result := mustData(t, env)
	files, _ := result["files"].([]any)
	if len(files) != 2 {
		t.Fatalf("files=%v", result["files"])
	}
	absDir, _ := result["absoluteDir"].(string)
	data, err := os.ReadFile(filepath.Join(absDir, "slide-01.png"))
	if err != nil {
		t.Fatal(err)
	}
	if len(data) < 8 || string(data[:4]) != "\x89PNG" {
		t.Fatalf("png signature wrong: %v", data[:8])
	}
	_ = workspace
}

// FindChromeForTest is a tiny indirection so this test file stays in the api
// package without importing the collectors binary lookup directly.
func FindChromeForTest() string {
	for _, candidate := range []string{
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
		"/usr/bin/google-chrome",
	} {
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	if v := os.Getenv("MEDIADESK_CHROME_PATH"); v != "" {
		return v
	}
	return ""
}

func TestMediaImportTranscribeAndJianying(t *testing.T) {
	handler, workspace := newTestServer(t)
	project := createProjectViaAPI(t, handler, "媒体项目")
	projectID, _ := project["id"].(string)
	folderRel, _ := project["folderRelPath"].(string)

	srcDir := t.TempDir()
	videoPath := filepath.Join(srcDir, "clip.mp4")
	if err := os.WriteFile(videoPath, []byte("fake-mp4-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	pngPath := filepath.Join(srcDir, "cover.png")
	if err := os.WriteFile(pngPath, []byte("\x89PNG\r\n\x1a\nfake"), 0o644); err != nil {
		t.Fatal(err)
	}
	env := call(t, handler, "media.import", projectID, []string{videoPath, pngPath})
	imported := mustData(t, env)
	assets, _ := imported["assets"].([]any)
	if len(assets) != 2 {
		t.Fatalf("imported=%v", imported)
	}
	var videoAssetID string
	for _, a := range assets {
		m, _ := a.(map[string]any)
		if m["kind"] == "video" {
			videoAssetID, _ = m["id"].(string)
		}
	}
	if videoAssetID == "" {
		t.Fatal("video asset missing")
	}
	if _, err := os.Stat(filepath.Join(workspace, "projects", filepath.FromSlash(folderRel), "media", "clip.mp4")); err != nil {
		t.Fatalf("imported file not copied: %v", err)
	}

	// subtitles srt round-trip
	env = call(t, handler, "media.saveSubtitles", map[string]any{
		"assetId": videoAssetID,
		"cues": []map[string]any{
			{"startMs": float64(0), "endMs": float64(1500), "text": "第一句"},
			{"startMs": float64(1500), "endMs": float64(3000), "text": "第二句"},
		},
	})
	if !env.OK {
		t.Fatalf("saveSubtitles: %+v", env.Error)
	}
	env = call(t, handler, "media.readSrt", map[string]any{"assetId": videoAssetID})
	srt := mustData(t, env)["srt"].(string)
	if !strings.Contains(srt, "00:00:00,000 --> 00:00:01,500") || !strings.Contains(srt, "第一句") {
		t.Fatalf("srt format wrong:\n%s", srt)
	}
	env = call(t, handler, "media.exportSrt", map[string]any{"assetId": videoAssetID})
	if !env.OK {
		t.Fatalf("exportSrt: %+v", env.Error)
	}
	if _, err := os.Stat(filepath.Join(workspace, "projects", filepath.FromSlash(folderRel), "media", "clip.srt")); err != nil {
		t.Fatalf("srt file not written: %v", err)
	}

	// jianying export (fake video has no duration -> 5s placeholder clip)
	env = call(t, handler, "media.exportJianying", map[string]any{"projectId": projectID, "copyToDraftRoot": false})
	jy := mustData(t, env)
	draftPath := filepath.Join(jy["absoluteDir"].(string), "draft_content.json")
	data, err := os.ReadFile(draftPath)
	if err != nil {
		t.Fatalf("draft_content missing: %v", err)
	}
	var draft map[string]any
	if json.Unmarshal(data, &draft) != nil {
		t.Fatal("draft_content not JSON")
	}
	if _, err := os.Stat(filepath.Join(jy["absoluteDir"].(string), "materials", "clip.mp4")); err != nil {
		t.Fatalf("draft materials missing: %v", err)
	}
}

func TestMediaTranscribeWhisperMock(t *testing.T) {
	handler, _ := newTestServer(t)
	project := createProjectViaAPI(t, handler, "转写项目")
	projectID, _ := project["id"].(string)

	whisper := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/audio/transcriptions" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("content-type", "application/json")
		_, _ = w.Write([]byte(`{"text":"你好世界","segments":[{"start":0,"end":1.5,"text":"你好"},{"start":1.5,"end":3,"text":"世界"}]}`))
	}))
	defer whisper.Close()

	env := call(t, handler, "settings.saveKey", map[string]any{"providerId": "openai", "key": "sk-test"})
	_ = mustData(t, env)
	env = call(t, handler, "settings.saveAsrTools", map[string]any{
		"mode": "whisper", "baseUrl": whisper.URL, "model": "whisper-1",
	})
	if !env.OK {
		t.Fatalf("saveAsrTools: %+v", env.Error)
	}

	srcDir := t.TempDir()
	audioPath := filepath.Join(srcDir, "voice.wav")
	_ = os.WriteFile(audioPath, []byte("RIFFfake"), 0o644)
	env = call(t, handler, "media.import", projectID, []string{audioPath})
	imported := mustData(t, env)
	assets, _ := imported["assets"].([]any)
	if len(assets) != 1 {
		t.Fatalf("import audio failed: %v", imported)
	}
	assetID, _ := assets[0].(map[string]any)["id"].(string)
	env = call(t, handler, "media.transcribe", map[string]any{"assetId": assetID})
	result := mustData(t, env)
	cues, _ := result["cues"].([]any)
	if len(cues) != 2 {
		t.Fatalf("transcribe cues=%v", result)
	}
	_ = bytes.MinRead
}
