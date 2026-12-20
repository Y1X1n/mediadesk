package api

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"mediadesk-go/internal/workcomments"
)

// Scheduled runs keep only the linked comment text and its public metrics.
func (s *Server) importWorkComments(ctx context.Context, link string, limit int) (workcomments.Report, error) {
	var empty workcomments.Report
	if err := ctx.Err(); err != nil {
		return empty, err
	}
	if limit < 1 || limit > 1000 {
		return empty, errors.New("评论数量应在 1 到 1000 条之间")
	}
	if err := workcomments.CheckLink(s.Store.Reader(), link); err != nil {
		return empty, err
	}
	tool := findDouyinDL()
	if tool == "" || douyinDLCookieLoginStatus() != "logged_in" {
		return empty, errors.New("请检查抖音采集工具和登录状态")
	}
	dir, err := os.MkdirTemp("", "mediadesk-comments-")
	if err != nil {
		return empty, errors.New("无法准备评论临时目录")
	}
	defer os.RemoveAll(dir)
	out := filepath.Join(dir, "data")
	if err = os.Mkdir(out, 0700); err != nil {
		return empty, errors.New("无法准备评论输出目录")
	}
	cfg := filepath.Join(dir, "config.yml")
	link = strings.SplitN(strings.SplitN(link, "?", 2)[0], "#", 2)[0]
	body := douyinBatchConfig(link, out, "post", 1, false, false, true, readDouyinAgentCookies(), commentOptions{maxComments: limit}) +
		"database: false\nauto_cookie: false\nbrowser_fallback:\n  enabled: false\n"
	if err = os.WriteFile(cfg, []byte(body), 0600); err != nil {
		return empty, errors.New("无法准备评论采集参数")
	}
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, tool, "-c", cfg)
	cmd.Dir = dir
	cmd.Env = withSystemProxyEnv(os.Environ())
	runErr := cmd.Run()
	if ctx.Err() != nil {
		return empty, errors.New("评论采集已取消或超时")
	}
	var exit *exec.ExitError
	if errors.As(runErr, &exit) && exit.ExitCode() == 3 {
		return empty, errors.New("请在抖音采集工具中重新登录")
	}
	// The private output directory did not exist before this request.
	report := workcomments.ImportDownload(s.Store.DB, link, out, time.Time{})
	if report.Files == 0 {
		if runErr != nil {
			return empty, errors.New("抖音未返回评论文件，请核对作品链接和登录状态")
		}
		return report, errors.New(report.Message)
	}
	if runErr != nil || report.Partial {
		report.Partial = true
		return report, errors.New("评论采集不完整，已保留可用原文")
	}
	return report, nil
}
