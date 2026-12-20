package api

import (
	"database/sql"
	"errors"
	"strings"

	"mediadesk-go/internal/corpus"
)

var errTodayPlatform = errors.New("今日选题只接受抖音、视频号、TikTok 或 X；其他来源仍可在原页面查看。")

func todayWorkPlatform(platform string, url *string) bool {
	return corpus.IsPlatform(platform) && (url == nil || strings.TrimSpace(*url) == "" || corpus.PlatformOf(*url) == platform)
}

func todayReferencePlatform(platform string, url *string) bool {
	if url == nil || strings.TrimSpace(*url) == "" {
		// Locally imported work may retain a known platform without a saved URL.
		return corpus.IsPlatform(platform)
	}
	actual := corpus.PlatformOf(*url)
	// Older manual references use "web" even for known links.
	return actual != "" && (platform == "" || platform == "web" || platform == actual)
}

func checkTodayReference(q todayReader, id string) error {
	var platform string
	var url *string
	err := q.QueryRow(`SELECT platform,url FROM references_items WHERE id=?
		AND status='active' AND `+liveReferenceFilter, id).Scan(&platform, &url)
	if err == nil && !todayReferencePlatform(platform, url) {
		return errTodayPlatform
	}
	return err
}

func unavailableTodaySource(err error) bool {
	return errors.Is(err, sql.ErrNoRows) || errors.Is(err, errTodayPlatform)
}
