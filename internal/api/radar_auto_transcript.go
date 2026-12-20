package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

// Auto transcript: the AI pipeline obtains a work's spoken script on its own —
// download the video with douyin-dl, transcribe locally with Whisper, and store
// the text as the reference's content so breakdown/analysis can run on it. The
// user never copies a transcript by hand.

var douyinVideoURLRe = regexp.MustCompile(`^https?://(?:www\.)?douyin\.com/video/(\d{15,20})(?:[/?#]|$)`)

func canonicalDouyinVideoURL(raw string) string {
	m := douyinVideoURLRe.FindStringSubmatch(strings.TrimSpace(raw))
	if m == nil {
		return ""
	}
	return "https://www.douyin.com/video/" + m[1]
}

func runDouyinDLBatch(timeout time.Duration, dir string, args ...string) (string, int, error) {
	path := findDouyinDL()
	if path == "" {
		return "", -1, fmt.Errorf("未找到 douyin-dl（安装：uv tool install douyin-dl-cli）")
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Dir = dir
	cmd.Env = withSystemProxyEnv(os.Environ())
	out, err := cmd.CombinedOutput()
	if ctx.Err() == context.DeadlineExceeded {
		return string(out), -1, fmt.Errorf("douyin-dl 执行超时（%s）", timeout.Round(time.Second))
	}
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			return string(out), exitErr.ExitCode(), nil
		}
		return string(out), -1, err
	}
	return string(out), 0, nil
}

func findDownloadedMedia(root string) string {
	media := ""
	_ = filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err != nil || entry.IsDir() || media != "" {
			return nil
		}
		switch strings.ToLower(filepath.Ext(entry.Name())) {
		case ".mp4", ".mov", ".m4v", ".webm", ".mkv", ".mp3", ".m4a":
			media = path
		}
		return nil
	})
	return media
}

func transcriptFromResult(data map[string]any, dir string) string {
	if items, ok := data["items"].([]any); ok {
		for _, raw := range items {
			item, _ := raw.(map[string]any)
			if item == nil {
				continue
			}
			if p, ok := item["transcript_path"].(string); ok && p != "" {
				if body, err := os.ReadFile(p); err == nil {
					if text := strings.TrimSpace(string(body)); text != "" {
						return text
					}
				}
			}
		}
	}
	text := ""
	_ = filepath.WalkDir(dir, func(path string, entry os.DirEntry, err error) error {
		if err != nil || entry.IsDir() || text != "" || !strings.HasSuffix(strings.ToLower(entry.Name()), ".txt") {
			return nil
		}
		if body, readErr := os.ReadFile(path); readErr == nil {
			text = strings.TrimSpace(string(body))
		}
		return nil
	})
	return text
}

func (s *Server) handleRadarAutoTranscript(w http.ResponseWriter, args []json.RawMessage) {
	referenceID := firstArgString(args, argObject(args, 0), "referenceId")
	ref, err := s.getReference(referenceID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	if existing := strings.TrimSpace(ref.ContentText); len([]rune(existing)) >= 30 {
		writeOK(w, map[string]any{"reference": ref, "chars": len([]rune(existing)), "via": "existing", "reused": true})
		return
	}
	rawURL := ""
	if ref.URL != nil {
		rawURL = strings.TrimSpace(*ref.URL)
	}
	workURL := canonicalDouyinVideoURL(rawURL)
	if workURL == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "自动抓取逐字稿目前支持抖音作品链接（https://www.douyin.com/video/…）。")
		return
	}
	if findDouyinDL() == "" {
		s.writeErr(w, "ERR_IO", "未找到 douyin-dl（安装：uv tool install douyin-dl-cli）")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Minute)
	defer cancel()
	if douyinDLCookieLoginStatus() != "logged_in" {
		// Reuse the login already present in the shared MediaDesk Chrome window.
		if s.Collector == nil {
			s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", "需要先登录抖音：在 系统 → 抖音采集工具 点「扫码登录抖音」完成一次登录后再试。")
			return
		}
		cookies, loginErr := s.Collector.WaitPlatformLogin(ctx, "douyin", douyinLoginPageURL, 10*time.Second, douyinSessionCookieKeys)
		if loginErr != nil {
			s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", "需要先登录抖音：在 系统 → 抖音采集工具 点「扫码登录抖音」完成一次登录后再试。")
			return
		}
		if _, saveErr := writeDouyinDLCookies(cookies); saveErr != nil {
			s.writeErr(w, "ERR_IO", "保存抖音登录态失败："+saveErr.Error())
			return
		}
	}
	runnerDir, err := os.MkdirTemp("", "mediadesk-auto-transcript-")
	if err != nil {
		s.writeErr(w, "ERR_IO", "无法创建临时目录："+err.Error())
		return
	}
	defer os.RemoveAll(runnerDir)
	mediaDir := filepath.Join(runnerDir, "media")
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		s.writeErr(w, "ERR_IO", "无法创建媒体目录："+err.Error())
		return
	}
	configPath := filepath.Join(runnerDir, "download.yml")
	cfg := douyinBatchYAML(workURL, mediaDir, "post", 1, true, true, false, readDouyinAgentCookies())
	if err := os.WriteFile(configPath, []byte(cfg), 0o600); err != nil {
		s.writeErr(w, "ERR_IO", "无法写入下载配置："+err.Error())
		return
	}
	output, code, runErr := runDouyinDLBatch(4*time.Minute, runnerDir, "-c", configPath)
	if runErr != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "下载视频失败："+runErr.Error())
		return
	}
	if code == 3 {
		s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", "抖音登录态已失效：请在 系统 → 抖音采集工具 重新扫码登录后再试。")
		return
	}
	if code != 0 {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "douyin-dl 下载视频失败：\n"+tailText(output, 400))
		return
	}
	mediaPath := findDownloadedMedia(mediaDir)
	if mediaPath == "" {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "douyin-dl 未产出视频文件：\n"+tailText(output, 400))
		return
	}
	// The first run also downloads the Whisper model (~140MB), so allow generous time.
	transcriptData, tErr := runDouyinDL(25*time.Minute, "agent", "transcribe", mediaPath, "--model", "base", "--language", "zh", "--out", mediaDir)
	if tErr != nil {
		writeDouyinDLErr(w, s, tErr)
		return
	}
	transcript := transcriptFromResult(transcriptData, mediaDir)
	if len([]rune(transcript)) == 0 {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "Whisper 没有产出逐字稿（视频可能没有人声或转写失败）。")
		return
	}
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(`UPDATE references_items SET content_text = ?, updated_at = ? WHERE id = ?`, transcript, now, ref.ID); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if ref.URL != nil {
		_, _ = s.Store.DB.Exec(`UPDATE creator_works SET transcript = ?, updated_at = ? WHERE url = ?`, transcript, now, *ref.URL)
	}
	updated, err := s.getReference(ref.ID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"reference": updated, "chars": len([]rune(transcript)), "via": "douyin-dl+whisper"})
}
