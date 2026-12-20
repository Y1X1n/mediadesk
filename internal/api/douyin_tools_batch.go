package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"mediadesk-go/internal/workcomments"
)

// douyin-dl CLI batch download mode: a generated config.yml is handed to
// `douyin-dl -c <config>` in a private runner dir (cookies never land in the
// workspace), and the resulting files are listed from the workspace output dir.

var douyinDownloadModes = map[string]bool{
	"post": true, "like": true, "mix": true, "allmix": true,
	"music": true, "collect": true, "collectmix": true,
}

func yamlQuote(v string) string {
	b, err := json.Marshal(v)
	if err != nil {
		return `""`
	}
	return string(b)
}

func readDouyinAgentCookies() map[string]string {
	cookies := map[string]string{}
	path := douyinDLCookies()
	if path == "" {
		return cookies
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return cookies
	}
	var parsed map[string]any
	if json.Unmarshal(raw, &parsed) != nil {
		return cookies
	}
	for key, value := range parsed {
		if s, ok := value.(string); ok && strings.TrimSpace(s) != "" {
			cookies[key] = s
		}
	}
	return cookies
}

func douyinBatchYAML(rawURL, outDir, mode string, limit int, video, withJSON, withComments bool, cookies map[string]string) string {
	return douyinBatchConfig(rawURL, outDir, mode, limit, video, withJSON, withComments, cookies, commentOptions{})
}

type commentOptions struct {
	includeReplies bool
	maxComments    int
}

func douyinBatchConfig(rawURL, outDir, mode string, limit int, video, withJSON, withComments bool, cookies map[string]string, options commentOptions) string {
	var b strings.Builder
	fmt.Fprintf(&b, "link:\n  - %s\n", yamlQuote(rawURL))
	fmt.Fprintf(&b, "path: %s\n", yamlQuote(outDir))
	fmt.Fprintf(&b, "mode: [%s]\n", yamlQuote(mode))
	fmt.Fprintf(&b, "number:\n  %s: %d\n", mode, limit)
	fmt.Fprintf(&b, "video: %t\njson: %t\n", video, withJSON)
	b.WriteString("thread: 3\n")
	fmt.Fprintf(&b, "comments:\n  enabled: %t\n  include_replies: %t\n", withComments, options.includeReplies)
	if withComments && options.maxComments > 0 {
		fmt.Fprintf(&b, "  max_comments: %d\n", options.maxComments)
	}
	if len(cookies) > 0 {
		keys := make([]string, 0, len(cookies))
		for key := range cookies {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		b.WriteString("cookies:\n")
		for _, key := range keys {
			fmt.Fprintf(&b, "  %s: %s\n", yamlQuote(key), yamlQuote(cookies[key]))
		}
	}
	return b.String()
}

func boolArg(obj map[string]any, key string, fallback bool) bool {
	if v, ok := obj[key].(bool); ok {
		return v
	}
	return fallback
}

func tailText(s string, limit int) string {
	s = strings.TrimSpace(s)
	runes := []rune(s)
	if len(runes) <= limit {
		return s
	}
	return string(runes[len(runes)-limit:])
}

// listDouyinOutputs walks the output directory and returns relative paths,
// skipping dot files, the downloader history database and our own temp files.
func listDouyinOutputs(root string) []string {
	files := []string{}
	_ = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || len(files) >= 120 {
			return nil
		}
		if entry.IsDir() {
			return nil
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") || strings.HasPrefix(name, "dy_downloader.db") {
			return nil
		}
		rel, relErr := filepath.Rel(root, path)
		if relErr != nil {
			return nil
		}
		files = append(files, filepath.ToSlash(rel))
		return nil
	})
	sort.Strings(files)
	return files
}

func (s *Server) handleDouyinToolsDownload(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	rawURL := strings.TrimSpace(strField(obj, "url"))
	if rawURL == "" {
		rawURL = strings.TrimSpace(argString(args, 0))
	}
	if rawURL == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请提供抖音作品、主页或合集链接。")
		return
	}
	path := findDouyinDL()
	if path == "" {
		s.writeErr(w, "ERR_IO", "未找到 douyin-dl（安装：uv tool install douyin-dl-cli）")
		return
	}
	mode := strings.TrimSpace(strField(obj, "mode"))
	if mode == "" {
		mode = "post"
	}
	if !douyinDownloadModes[mode] {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "不支持的下载模式："+mode)
		return
	}
	limit := douyinBoundedInt(obj, "limit", 10, 0, 500)
	video := boolArg(obj, "video", true)
	withJSON := boolArg(obj, "json", false)
	withComments := boolArg(obj, "comments", false)
	defaultDir := filepath.Join(time.Now().Format("20060102-150405"), mode)
	outDir := s.douyinToolOutputDir(strField(obj, "out"), defaultDir)
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		s.writeErr(w, "ERR_IO", "无法创建下载目录："+err.Error())
		return
	}

	runnerDir, err := os.MkdirTemp("", "mediadesk-douyin-dl-")
	if err != nil {
		s.writeErr(w, "ERR_IO", "无法创建临时运行目录："+err.Error())
		return
	}
	defer os.RemoveAll(runnerDir)
	configPath := filepath.Join(runnerDir, "config.yml")
	options := commentOptions{includeReplies: boolArg(obj, "includeReplies", false), maxComments: douyinBoundedInt(obj, "commentLimit", 0, 0, 1000)}
	configBody := douyinBatchConfig(rawURL, outDir, mode, limit, video, withJSON, withComments, readDouyinAgentCookies(), options)
	if err := os.WriteFile(configPath, []byte(configBody), 0o600); err != nil {
		s.writeErr(w, "ERR_IO", "无法写入下载配置："+err.Error())
		return
	}

	timeoutSec := douyinBoundedInt(obj, "timeoutSec", 600, 30, 1800)
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(timeoutSec)*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "-c", configPath)
	cmd.Dir = runnerDir
	cmd.Env = withSystemProxyEnv(os.Environ())
	started := time.Now()
	output, runErr := cmd.CombinedOutput()
	if ctx.Err() == context.DeadlineExceeded {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", fmt.Sprintf("douyin-dl 批量下载超时（%d 秒），已保留已下载的文件。", timeoutSec))
		return
	}
	tail := tailText(string(output), 1200)
	if runErr != nil {
		exitCode := -1
		var exitErr *exec.ExitError
		if errors.As(runErr, &exitErr) {
			exitCode = exitErr.ExitCode()
		}
		switch exitCode {
		case 3:
			s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", "登录态失效：请在「抖音采集工具」重新扫码登录后再试。\n"+tail)
		case 1:
			s.writeErr(w, "ERR_PROVIDER_REQUEST", "douyin-dl 批量下载未成功：\n"+tail)
		default:
			s.writeErr(w, "ERR_PROVIDER_REQUEST", "douyin-dl 批量下载失败（退出码 "+strconv.Itoa(exitCode)+"）：\n"+tail)
		}
		return
	}
	files := listDouyinOutputs(outDir)
	result := map[string]any{
		"via":    "douyin-dl",
		"path":   outDir,
		"count":  len(files),
		"files":  files,
		"output": tail,
		"mode":   mode,
		"limit":  limit,
		"video":  video,
		"json":   withJSON,
	}
	if withComments {
		report := workcomments.ImportDownload(s.Store.DB, rawURL, outDir, started)
		result["commentImport"] = report
		result["output"] = tail + "\n" + report.Message
	}
	writeOK(w, result)
}
