package api

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

const fakeDownloadTranscribeScript = `
if [ "$1" = "-c" ]; then
  cp "$2" "$DY_CFG_LOG"
  out=$(sed -n 's/^path: "\(.*\)"$/\1/p' "$2")
  mkdir -p "$out/sub"
  printf 'fakevideo' > "$out/sub/001.mp4"
  printf 'banner\n=== Overall Summary ===\n1 saved\n'
  exit 0
fi
if [ "$1" = "agent" ] && [ "$2" = "transcribe" ]; then
  media="$3"
  printf '大家好，今天我们来拆解一个对标作品的完整口播逐字稿，从钩子开头到结构推进再到结尾转化。' > "$media.txt"
  printf '{"schema":1,"ok":true,"verb":"transcribe","data":{"items":[{"input":"%s","transcript_path":"%s.txt"}],"count":1,"failed":0}}\n' "$media" "$media"
  exit 0
fi
exit 2
`

func TestRadarAutoTranscriptDownloadsAndTranscribes(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake CLI is POSIX only")
	}
	srv, handler, _ := newDouyinToolsTestServer(t)
	withDouyinCookies(t)
	cfgLog := filepath.Join(t.TempDir(), "download-cfg.log")
	t.Setenv("DY_CFG_LOG", cfgLog)
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, fakeDownloadTranscribeScript))

	imported := call(t, handler, "discover.importResolved", map[string]any{
		"title": "对标作品：自动抓取逐字稿", "sourceLayer": "douyin_public",
		"sourceItemId": "7300000000000000777", "url": "https://www.douyin.com/video/7300000000000000777", "likes": 12,
	})
	if !imported.OK {
		t.Fatalf("importResolved failed: %+v", imported.Error)
	}
	refID := mustData(t, imported)["id"].(string)

	res := call(t, handler, "radar.autoTranscript", map[string]any{"referenceId": refID})
	if !res.OK {
		t.Fatalf("autoTranscript failed: %+v", res.Error)
	}
	data := mustData(t, res)
	ref, _ := data["reference"].(map[string]any)
	if ref == nil {
		t.Fatalf("reference missing: %+v", data)
	}
	content, _ := ref["contentText"].(string)
	if !strings.Contains(content, "对标作品的完整口播逐字稿") || data["via"] != "douyin-dl+whisper" {
		t.Fatalf("transcript not stored: %+v", data)
	}
	if int(data["chars"].(float64)) != len([]rune(content)) {
		t.Fatalf("chars mismatch: %v vs %d", data["chars"], len([]rune(content)))
	}
	cfgRaw, err := os.ReadFile(cfgLog)
	if err != nil {
		t.Fatalf("download config not passed: %v", err)
	}
	cfg := string(cfgRaw)
	for _, want := range []string{`- "https://www.douyin.com/video/7300000000000000777"`, "video: true", "post: 1"} {
		if !strings.Contains(cfg, want) {
			t.Fatalf("download config missing %q:\n%s", want, cfg)
		}
	}
	var stored string
	if err := srv.Store.DB.QueryRow(`SELECT content_text FROM references_items WHERE id = ?`, refID).Scan(&stored); err != nil || stored != content {
		t.Fatalf("db content not updated: %q (%v)", stored, err)
	}

	// A reference that already has a transcript is reused, not re-downloaded.
	if err := os.Remove(cfgLog); err != nil {
		t.Fatal(err)
	}
	again := call(t, handler, "radar.autoTranscript", map[string]any{"referenceId": refID})
	if !again.OK || mustData(t, again)["reused"] != true {
		t.Fatalf("existing transcript must be reused: %+v", again)
	}
	if _, statErr := os.Stat(cfgLog); statErr == nil {
		t.Fatalf("reused transcript must not re-run the downloader")
	}
}

func TestRadarAutoTranscriptRejectsNonDouyinReference(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake CLI is POSIX only")
	}
	_, handler, _ := newDouyinToolsTestServer(t)
	withDouyinCookies(t)
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, fakeDownloadTranscribeScript))
	imported := call(t, handler, "radar.importText", map[string]any{"title": "外部文章", "text": "这是一段外部文章正文，不属于抖音作品，不能自动抓取视频。"})
	if !imported.OK {
		t.Fatalf("importText failed: %+v", imported.Error)
	}
	refID := mustData(t, imported)["id"].(string)
	res := call(t, handler, "radar.autoTranscript", map[string]any{"referenceId": refID})
	if res.OK || res.Error == nil || res.Error.Code != "ERR_INVALID_ARGUMENT" {
		t.Fatalf("non-douyin reference must be rejected: %+v", res)
	}
}
