package collectors

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/numparse"
)

//go:embed extractors.js
var extractorsJS string

type executor struct {
	driver   *ChromeCdpDriver
	injected bool
}

func newExecutor(driver *ChromeCdpDriver) *executor { return &executor{driver: driver} }

func (e *executor) ensureInjected(ctx context.Context) error {
	if e.injected {
		return nil
	}
	var ignored any
	if err := e.driver.Evaluate(ctx, extractorsJS, &ignored); err != nil {
		return err
	}
	e.injected = true
	return nil
}

func (e *executor) invalidate() { e.injected = false }

func (e *executor) call(ctx context.Context, fnName string, args ...any) (json.RawMessage, error) {
	if err := e.ensureInjected(ctx); err != nil {
		return nil, err
	}
	parts := make([]string, 0, len(args))
	for _, a := range args {
		data, _ := json.Marshal(a)
		parts = append(parts, string(data))
	}
	code := fmt.Sprintf("globalThis.__mediadeskExtractors.%s(%s)", fnName, strings.Join(parts, ","))
	var raw json.RawMessage
	if err := e.driver.Evaluate(ctx, code, &raw); err != nil {
		// SPAs may navigate/reload after injection (registry gone from the new
		// document while injected=true is cached). Re-inject once and retry.
		e.injected = false
		if ierr := e.ensureInjected(ctx); ierr != nil {
			return nil, ierr
		}
		if err2 := e.driver.Evaluate(ctx, code, &raw); err2 != nil {
			return nil, err2
		}
	}
	return raw, nil
}

func decodeInto[T any](raw json.RawMessage) (T, error) {
	var out T
	err := json.Unmarshal(raw, &out)
	return out, err
}

func countMetric(value any) *int64 {
	return numparse.Truncate(value)
}

func parseCountToken(text string) *int64 {
	return numparse.LeadingToken(text)
}

// ---------- Douyin ----------

type douyinSnapshot struct {
	Error     string                   `json:"error"`
	Videos    []analytics.CollectedRow `json:"videos"`
	Signature string                   `json:"signature"`
	Finished  bool                     `json:"finished"`
	Scroll    bool                     `json:"scroll"`
}

func collectDouyin(ctx context.Context, ex *executor) (analytics.CollectResultRows, error) {
	state := struct {
		byID      map[string]analytics.CollectedRow
		seenPages map[string]bool
		lastSig   string
		stalls    int
	}{byID: map[string]analytics.CollectedRow{}, seenPages: map[string]bool{}}
	waitFresh := func() (douyinSnapshot, bool, error) {
		var last douyinSnapshot
		for attempt := 0; attempt < 120; attempt++ {
			raw, err := ex.call(ctx, "readDouyinPage")
			if err != nil {
				return last, false, err
			}
			var snap douyinSnapshot
			// null page (not ready) decodes to zero value; distinguish via raw text
			if string(raw) == "null" {
				last = douyinSnapshot{}
			} else {
				if err := json.Unmarshal(raw, &snap); err != nil {
					return last, false, err
				}
				last = snap
			}
			if snap.Error != "" {
				return last, false, fmt.Errorf("%s", snap.Error)
			}
			if string(raw) != "null" && snap.Signature != state.lastSig {
				return snap, true, nil
			}
			ex.driver.Sleep(250)
		}
		return last, false, nil
	}

	for round := 0; round < 500; round++ {
		snap, changed, err := waitFresh()
		if err != nil {
			return analytics.CollectResultRows{}, err
		}
		if !changed {
			if !snap.Scroll {
				if state.lastSig == "" {
					return analytics.CollectResultRows{}, fmt.Errorf("抖音作品列表迟迟未出现，请确认采集窗口停留在作品管理页")
				}
				return analytics.CollectResultRows{}, fmt.Errorf("抖音翻页后列表内容没有变化，已中止本次采集")
			}
			if snap.Finished {
				state.stalls++
			} else {
				state.stalls++
			}
			if snap.Finished || state.stalls >= 3 {
				return analytics.CollectResultRows{Rows: rowsFromMap(state.byID)}, nil
			}
			_, _ = ex.call(ctx, "scrollWorkList")
			ex.driver.Sleep(500)
			continue
		}
		state.stalls = 0
		if state.seenPages[snap.Signature] {
			return analytics.CollectResultRows{}, fmt.Errorf("抖音分页出现重复页，数据可能不完整，已中止且不保存")
		}
		state.seenPages[snap.Signature] = true
		for _, video := range snap.Videos {
			if video.ID != nil {
				state.byID[*video.ID] = video
			}
		}
		if snap.Finished {
			return analytics.CollectResultRows{Rows: rowsFromMap(state.byID)}, nil
		}
		state.lastSig = snap.Signature
		if snap.Scroll {
			_, _ = ex.call(ctx, "scrollWorkList")
		} else {
			_, _ = ex.call(ctx, "clickDouyinNext")
		}
		// No fixed post-click sleep: waitFresh polls at 250ms until the
		// signature flips (same 30s overall cap).
	}
	return analytics.CollectResultRows{}, fmt.Errorf("抖音作品页数超过安全上限，本次采集未保存")
}

func rowsFromMap(m map[string]analytics.CollectedRow) []analytics.CollectedRow {
	out := make([]analytics.CollectedRow, 0, len(m))
	for _, v := range m {
		out = append(out, v)
	}
	sort.Slice(out, func(i, j int) bool {
		var a, b string
		if out[i].PublishedAt != nil {
			a = *out[i].PublishedAt
		}
		if out[j].PublishedAt != nil {
			b = *out[j].PublishedAt
		}
		return a > b
	})
	return out
}

// ---------- XHS ----------

type xhsCard struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	Unpublished bool     `json:"unpublished"`
	Time        string   `json:"time"`
	Stats       []string `json:"stats"`
	CoverURL    *string  `json:"coverUrl"`
}

type xhsSnapshot struct {
	Error   string    `json:"error"`
	Cards   []xhsCard `json:"cards"`
	Next    bool      `json:"next"`
	Ended   bool      `json:"ended"`
	EndText bool      `json:"endText"`
	Empty   bool      `json:"empty"`
	Total   *int64    `json:"total"`
}

func collectXhs(ctx context.Context, ex *executor) (analytics.CollectResultRows, error) {
	collected := map[string]analytics.CollectedRow{}
	encountered := map[string]bool{}
	idleRounds := 0
	readSnap := func() (xhsSnapshot, error) {
		raw, err := ex.call(ctx, "readXhsPage")
		if err != nil {
			return xhsSnapshot{}, err
		}
		return decodeInto[xhsSnapshot](raw)
	}
	snap, err := readSnap()
	if err != nil {
		return analytics.CollectResultRows{}, err
	}
	for i := 0; i < 120 && snap.Error == "" && len(snap.Cards) == 0 && !snap.Empty; i++ {
		ex.driver.Sleep(250)
		snap, err = readSnap()
		if err != nil {
			return analytics.CollectResultRows{}, err
		}
	}
	for round := 0; round < 500; round++ {
		if snap.Error != "" {
			return analytics.CollectResultRows{}, fmt.Errorf("%s", snap.Error)
		}
		knownBefore := len(encountered)
		for _, card := range snap.Cards {
			if card.ID == "" || !isWordID(card.ID) {
				return analytics.CollectResultRows{}, fmt.Errorf("小红书有一篇笔记未能读到编号，无法完整采集")
			}
			encountered[card.ID] = true
			if card.Unpublished {
				continue
			}
			if card.Title == "" || len(card.Stats) < 5 || countMetric(card.Stats[0]) == nil {
				return analytics.CollectResultRows{}, fmt.Errorf("小红书笔记「%s」的展示指标不完整", card.ID)
			}
			stats := make([]*int64, len(card.Stats))
			for i, s := range card.Stats {
				stats[i] = countMetric(s)
			}
			var publishedAt *string
			if card.Time != "" {
				if t, err := time.Parse("2006-01-02 15:04:05-07:00", card.Time+":00+08:00"); err == nil {
					s := t.UTC().Format("2006-01-02T15:04:05.000Z")
					publishedAt = &s
				} else if t, err := time.ParseInLocation("2006-01-02 15:04", card.Time, time.FixedZone("CST", 8*3600)); err == nil {
					s := t.UTC().Format("2006-01-02T15:04:05.000Z")
					publishedAt = &s
				}
			}
			url := "https://www.xiaohongshu.com/explore/" + card.ID
			extra := map[string]any{}
			if card.CoverURL != nil && *card.CoverURL != "" {
				extra["coverUrl"] = *card.CoverURL
			}
			collected[card.ID] = analytics.CollectedRow{
				ID: &card.ID, Title: card.Title, URL: &url, PublishedAt: publishedAt,
				Views: stats[0], Comments: stats[1], Likes: stats[2], Favorites: stats[3], Shares: stats[4],
				Extra: extra,
			}
		}
		exhausted := snap.Ended || snap.EndText ||
			(len(encountered) > 0 && snap.Total != nil && int64(len(encountered)) >= *snap.Total) ||
			(len(encountered) == 0 && snap.Empty)
		if exhausted {
			return analytics.CollectResultRows{Rows: rowsFromMap(collected)}, nil
		}
		signatureNow := ""
		for _, c := range snap.Cards {
			signatureNow += c.ID + "|"
		}
		if snap.Next {
			_, _ = ex.call(ctx, "clickXhsNext")
			advanced := false
			for i := 0; i < 40; i++ {
				ex.driver.Sleep(250)
				snap, err = readSnap()
				if err != nil {
					return analytics.CollectResultRows{}, err
				}
				sig := ""
				for _, c := range snap.Cards {
					sig += c.ID + "|"
				}
				if snap.Error != "" || sig != signatureNow {
					advanced = true
					break
				}
			}
			if !advanced {
				return analytics.CollectResultRows{}, fmt.Errorf("小红书点下一页后列表没有变化")
			}
		} else {
			if len(encountered) == knownBefore {
				idleRounds++
			} else {
				idleRounds = 0
			}
			if idleRounds >= 3 {
				return analytics.CollectResultRows{}, fmt.Errorf("小红书列表已没有新笔记且未出现结束标记（共读到 %d 篇），无法确认采全", len(encountered))
			}
			_, _ = ex.call(ctx, "xhsScroll")
			ex.driver.Sleep(600)
			snap, err = readSnap()
			if err != nil {
				return analytics.CollectResultRows{}, err
			}
		}
	}
	return analytics.CollectResultRows{}, fmt.Errorf("小红书笔记页数超过安全上限，本次采集未保存")
}

func isWordID(s string) bool {
	for _, r := range s {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-') {
			return false
		}
	}
	return s != ""
}

// ---------- Bilibili ----------

type bilibiliPageEnvelope struct {
	Error string          `json:"error"`
	Body  json.RawMessage `json:"body"`
}

func loadBilibiliPage(ctx context.Context, ex *executor, pageNumber int) ([]analytics.CollectedRow, int64, error) {
	raw, err := ex.call(ctx, "bilibiliFetchPage", pageNumber, 50)
	if err != nil {
		return nil, 0, err
	}
	var envelope bilibiliPageEnvelope
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return nil, 0, err
	}
	if envelope.Error != "" {
		return nil, 0, fmt.Errorf("%s", envelope.Error)
	}
	var body struct {
		Code int `json:"code"`
		Data struct {
			ArcAudits []struct {
				Archive map[string]any `json:"Archive"`
				Stat    map[string]any `json:"stat"`
			} `json:"arc_audits"`
			Page struct {
				Count int64 `json:"count"`
				Pn    *int  `json:"pn"`
			} `json:"page"`
		} `json:"data"`
	}
	if err := json.Unmarshal(envelope.Body, &body); err != nil {
		return nil, 0, err
	}
	if body.Code != 0 {
		if body.Code == -101 {
			return nil, 0, fmt.Errorf("B站登录状态已失效")
		}
		return nil, 0, fmt.Errorf("B站投稿列表接口返回错误")
	}
	total := body.Data.Page.Count
	if body.Data.Page.Pn != nil && *body.Data.Page.Pn != pageNumber {
		return nil, 0, fmt.Errorf("B站投稿列表返回结构异常")
	}
	expected := int64(50)
	remaining := total - int64(pageNumber-1)*50
	if remaining < expected {
		expected = remaining
	}
	if int64(len(body.Data.ArcAudits)) != expected {
		return nil, 0, fmt.Errorf("B站这一页的条数与总数对不上，请重试")
	}
	rows := []analytics.CollectedRow{}
	for _, item := range body.Data.ArcAudits {
		archive := item.Archive
		stats := item.Stat
		bvid, _ := archive["bvid"].(string)
		title, _ := archive["title"].(string)
		viewFloat, viewOK := stats["view"].(float64)
		if archive == nil || !isBVID(bvid) || strings.TrimSpace(title) == "" || !viewOK || viewFloat < 0 {
			return nil, 0, fmt.Errorf("B站有一篇投稿的结构不符合预期")
		}
		if state, ok := archive["state"].(float64); ok && state < 0 {
			continue
		}
		metric := func(key string) (*int64, error) {
			v, ok := stats[key]
			if !ok || v == nil {
				return nil, nil
			}
			f, ok := v.(float64)
			if !ok || f != float64(int64(f)) || f < 0 {
				return nil, fmt.Errorf("B站互动数据格式异常")
			}
			n := int64(f)
			return &n, nil
		}
		likes, err := metric("like")
		if err != nil {
			return nil, 0, err
		}
		comments, err := metric("reply")
		if err != nil {
			return nil, 0, err
		}
		favorites, err := metric("favorite")
		if err != nil {
			return nil, 0, err
		}
		shares, err := metric("share")
		if err != nil {
			return nil, 0, err
		}
		coin, err := metric("coin")
		if err != nil {
			return nil, 0, err
		}
		danmaku, err := metric("danmaku")
		if err != nil {
			return nil, 0, err
		}
		var publishedAt *string
		if pub, ok := archive["pubdate"].(float64); ok && pub > 0 {
			s := time.Unix(int64(pub), 0).UTC().Format("2006-01-02T15:04:05.000Z")
			publishedAt = &s
		}
		views := int64(viewFloat)
		url := "https://www.bilibili.com/video/" + bvid + "/"
		extra := map[string]any{}
		if pic, ok := archive["pic"].(string); ok && pic != "" {
			extra["coverUrl"] = pic
		}
		if coin != nil {
			extra["投币"] = *coin
		}
		if danmaku != nil {
			extra["弹幕"] = *danmaku
		}
		idCopy := bvid
		rows = append(rows, analytics.CollectedRow{
			ID: &idCopy, Title: title, URL: &url, PublishedAt: publishedAt,
			Views: &views, Likes: likes, Comments: comments, Favorites: favorites, Shares: shares, Extra: extra,
		})
	}
	return rows, total, nil
}

func isBVID(s string) bool {
	if len(s) != 12 || !strings.HasPrefix(s, "BV") {
		return false
	}
	for _, r := range s[2:] {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') {
			return false
		}
	}
	return true
}

func collectBilibili(ctx context.Context, ex *executor) (analytics.CollectResultRows, error) {
	uidRaw, err := ex.call(ctx, "bilibiliNavUid")
	if err != nil {
		return analytics.CollectResultRows{}, err
	}
	var ownerUID string
	_ = json.Unmarshal(uidRaw, &ownerUID)
	if !isDigitsOnly(ownerUID) {
		return analytics.CollectResultRows{}, fmt.Errorf("B站尚未登录，请先在采集窗口完成登录")
	}
	collected := []analytics.CollectedRow{}
	seen := map[string]bool{}
	var expectedTotal *int64
	for pn := 1; pn <= 200; pn++ {
		rows, total, err := loadBilibiliPage(ctx, ex, pn)
		if err != nil {
			return analytics.CollectResultRows{}, fmt.Errorf("B站采集失败：%w", err)
		}
		if expectedTotal != nil && *expectedTotal != total {
			return analytics.CollectResultRows{}, fmt.Errorf("B站采集失败：B站投稿总数在采集中发生变化，请重新采集")
		}
		expectedTotal = &total
		if (total+49)/50 > 200 {
			return analytics.CollectResultRows{}, fmt.Errorf("B站采集失败：B站投稿超过 10000 条上限，停止采集")
		}
		for _, row := range rows {
			if row.ID != nil {
				if seen[*row.ID] {
					return analytics.CollectResultRows{}, fmt.Errorf("B站采集失败：B站分页出现重复投稿，数据可能不完整")
				}
				seen[*row.ID] = true
			}
			collected = append(collected, row)
		}
		if int64(pn*50) >= total {
			uidAfterRaw, _ := ex.call(ctx, "bilibiliNavUid")
			var uidAfter string
			_ = json.Unmarshal(uidAfterRaw, &uidAfter)
			if uidAfter != ownerUID {
				return analytics.CollectResultRows{}, fmt.Errorf("B站采集失败：采集中途登录账号发生了变化，已中止")
			}
			return analytics.CollectResultRows{Rows: collected, UID: &ownerUID}, nil
		}
		ex.driver.Sleep(1000)
	}
	return analytics.CollectResultRows{}, fmt.Errorf("B站采集失败：B站投稿页数超过安全上限，本次采集未保存")
}

func isDigitsOnly(s string) bool {
	if s == "" || len(s) > 20 {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// ---------- Scrolling lists (channels / benchmark) ----------

type scrollSnapshot struct {
	Error     string                   `json:"error"`
	Rows      []analytics.CollectedRow `json:"rows"`
	Followers *int64                   `json:"followers"`
	Signature string                   `json:"signature"`
	Finished  bool                     `json:"finished"`
	Empty     bool                     `json:"empty"`
}

func collectByScrolling(ctx context.Context, ex *executor, readFn string, args []any, isComplete func(scrollSnapshot) bool, label string) (analytics.CollectResultRows, error) {
	byKey := map[string]analytics.CollectedRow{}
	var followers *int64
	previousSignature := ""
	idleRounds := 0
	waitMs := 250
	unchangedWaitMs := 0
	for round := 0; round < 500; round++ {
		raw, err := ex.call(ctx, readFn, args...)
		if err != nil {
			return analytics.CollectResultRows{}, err
		}
		state, err := decodeInto[scrollSnapshot](raw)
		if err != nil {
			return analytics.CollectResultRows{}, err
		}
		for i := 0; i < 40 && state.Error == "" && len(state.Rows) == 0 && !state.Empty; i++ {
			ex.driver.Sleep(250)
			raw, err = ex.call(ctx, readFn, args...)
			if err != nil {
				return analytics.CollectResultRows{}, err
			}
			state, _ = decodeInto[scrollSnapshot](raw)
		}
		if state.Error != "" {
			return analytics.CollectResultRows{}, fmt.Errorf("%s", state.Error)
		}
		if state.Followers != nil {
			followers = state.Followers
		}
		for _, row := range state.Rows {
			key := row.Title
			if row.ID != nil {
				key = *row.ID
			} else if row.URL != nil {
				key = row.Title + "|" + *row.URL
			}
			byKey[key] = row
		}
		signature := state.Signature
		if isComplete(state) {
			return analytics.CollectResultRows{Rows: rowsFromMap(byKey), Followers: followers}, nil
		}
		// Adaptive pacing: short waits while content is still arriving,
		// backing off when the list stops changing. Stopping requires both
		// repeated unchanged signatures and >=2s of cumulative idle wait,
		// replacing the fixed 1s-per-round sleep of the previous loop.
		changed := signature == "" || signature != previousSignature
		if changed {
			idleRounds = 0
			unchangedWaitMs = 0
			waitMs = 250
		} else {
			idleRounds++
			unchangedWaitMs += waitMs
		}
		if idleRounds >= 3 && unchangedWaitMs >= 2000 {
			return analytics.CollectResultRows{Rows: rowsFromMap(byKey), Followers: followers}, nil
		}
		previousSignature = signature
		_, _ = ex.call(ctx, "scrollWorkList")
		ex.driver.Sleep(waitMs)
		if !changed && waitMs < 1000 {
			waitMs *= 2
		}
	}
	return analytics.CollectResultRows{}, fmt.Errorf("%s滚动超过安全上限，本次采集未保存", label)
}

func collectChannels(ctx context.Context, ex *executor) (analytics.CollectResultRows, error) {
	return collectByScrolling(ctx, ex, "readChannelsPage", nil, func(s scrollSnapshot) bool {
		return s.Finished || s.Empty
	}, "视频号列表")
}

func collectBenchmark(ctx context.Context, ex *executor, expectedPath, origin string) (analytics.CollectResultRows, error) {
	return collectByScrolling(ctx, ex, "readBenchmarkPage", []any{expectedPath, origin}, func(s scrollSnapshot) bool {
		return false
	}, "对标主页")
}

// ---------- Followers ----------

func mustJSON(v any) string {
	data, _ := json.Marshal(v)
	return string(data)
}

func CollectByPlatform(ctx context.Context, driver *ChromeCdpDriver, platform string, benchmark *BenchmarkTarget) (analytics.CollectResultRows, error) {
	ex := newExecutor(driver)
	if err := checkHumanGate(ctx, ex); err != nil {
		return analytics.CollectResultRows{}, err
	}
	if benchmark != nil {
		return collectBenchmark(ctx, ex, benchmark.ExpectedPath, benchmark.Origin)
	}
	switch platform {
	case "douyin":
		return collectDouyin(ctx, ex)
	case "xiaohongshu", "xhs":
		return collectXhs(ctx, ex)
	case "bilibili":
		return collectBilibili(ctx, ex)
	case "channels":
		return collectChannels(ctx, ex)
	case "tiktok":
		return collectTikTok(ctx, ex)
	default:
		return analytics.CollectResultRows{}, fmt.Errorf("平台「%s」暂不支持作品采集", platform)
	}
}

type BenchmarkTarget struct {
	ExpectedPath string
	Origin       string
}

// CollectFollowersForDriver is the exported followers entry used by the service layer.
func CollectFollowersForDriver(ctx context.Context, driver *ChromeCdpDriver, platform string) (analytics.FollowerCollectResult, error) {
	return collectFollowers(ctx, newExecutor(driver), platform)
}

// ---------- human gate ----------

type HumanGateError struct{ Reason string }

func (e *HumanGateError) Error() string { return e.Reason }

func IsHumanGate(err error) bool {
	var target *HumanGateError
	return errors.As(err, &target)
}

// CheckHumanGate inspects the current page snapshot for login walls,
// captcha frames and blocking modals. On a hit it brings the dedicated
// Chrome window to the front so the user can act manually.
func CheckHumanGate(ctx context.Context, driver *ChromeCdpDriver) error {
	ex := newExecutor(driver)
	return checkHumanGate(ctx, ex)
}

func checkHumanGate(ctx context.Context, ex *executor) error {
	raw, err := ex.call(ctx, "detectHumanGate")
	if err != nil {
		return nil
	}
	var snap struct {
		Blocked bool   `json:"blocked"`
		Reason  string `json:"reason"`
	}
	if err := json.Unmarshal(raw, &snap); err != nil || !snap.Blocked {
		return nil
	}
	_, _ = ex.driver.Call(ctx, "Page.bringToFront", map[string]any{})
	reason := snap.Reason
	if reason == "" {
		reason = "页面存在登录/验证拦截"
	}
	return &HumanGateError{Reason: reason}
}

// ---------- YouTube / X works ----------
