package collectors

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"mediadesk-go/internal/analytics"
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
	if value == nil {
		return nil
	}
	s, ok := value.(string)
	if !ok {
		if f, ok := value.(float64); ok {
			v := int64(f)
			return &v
		}
		return nil
	}
	s = strings.TrimSpace(strings.ReplaceAll(s, ",", ""))
	mult := int64(1)
	switch {
	case strings.HasSuffix(s, "万") || strings.HasSuffix(s, "億") || strings.HasSuffix(s, "亿"):
		mult = 10000
		s = s[:len(s)-len("万")]
		if strings.HasSuffix(s, "億") || strings.HasSuffix(s, "亿") {
			mult = 100000000
		}
	case strings.HasSuffix(s, "w") || strings.HasSuffix(s, "W"):
		mult = 10000
		s = s[:len(s)-1]
	case strings.HasSuffix(s, "k") || strings.HasSuffix(s, "K"):
		mult = 1000
		s = s[:len(s)-1]
	case strings.HasSuffix(s, "m") || strings.HasSuffix(s, "M"):
		mult = 1000000
		s = s[:len(s)-1]
	}
	var f float64
	if _, err := fmt.Sscan(s, &f); err != nil {
		return nil
	}
	v := int64(f * float64(mult))
	return &v
}

func parseCountToken(text string) *int64 {
	cleaned := strings.ReplaceAll(text, ",", "")
	// take leading numeric token with optional unit
	end := 0
	for end < len(cleaned) {
		c := cleaned[end]
		if (c >= '0' && c <= '9') || c == '.' {
			end++
			continue
		}
		break
	}
	if end == 0 {
		return nil
	}
	numPart := cleaned[:end]
	rest := strings.TrimSpace(cleaned[end:])
	mult := int64(1)
	unit := ""
	if len(rest) > 0 {
		r := []rune(rest)
		unit = string(r[0])
	}
	switch strings.ToLower(unit) {
	case "万", "億", "亿", "w":
		mult = 10000
		if unit == "億" || unit == "亿" {
			mult = 100000000
		}
	case "k":
		mult = 1000
	case "m":
		mult = 1000000
	}
	var f float64
	if _, err := fmt.Sscan(numPart, &f); err != nil {
		return nil
	}
	v := int64(f * float64(mult))
	return &v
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

func parseChannelsFollowersText(text string) *analytics.FollowerCollectResult {
	total := parseCountToken(firstGroup(text, `关注者总数 \| ([\d,.万]+)`))
	if total == nil {
		return nil
	}
	history := []analytics.FollowerHistoryEntry{}
	for _, m := range channelHistoryRe.FindAllStringSubmatch(text, -1) {
		if len(m) < 8 {
			continue
		}
		day := m[1] + "-" + pad2(m[2]) + "-" + pad2(m[3])
		history = append(history, analytics.FollowerHistoryEntry{
			Day: day, Total: parseCountToken(m[7]), Gain: parseCountToken(m[5]), Loss: parseCountToken(m[6]),
		})
	}
	return &analytics.FollowerCollectResult{Total: *total, History: history}
}

func pad2(s string) string {
	if len(s) == 1 {
		return "0" + s
	}
	return s
}

func firstGroup(text, pattern string) string {
	m := mustRegexp(pattern).FindStringSubmatch(text)
	if len(m) < 2 {
		return ""
	}
	return m[1]
}

func parseYoutubeFollowersText(text string) *int64 {
	m := mustRegexp(`(?:当前订阅人数|Current subscribers)\s*\n?\s*([\d,.]+\s*[万KM]?)`).FindStringSubmatch(text)
	if len(m) < 2 {
		return nil
	}
	return parseCountToken(m[1])
}

func parseXLabel(label string) (views, likes, comments, favorites, shares int64) {
	read := func(pattern string) int64 {
		m := mustRegexp(`([\d,.]+[KM]?)\s+` + pattern).FindStringSubmatch(label)
		if len(m) < 2 {
			return 0
		}
		if v := parseCountToken(m[1]); v != nil {
			return *v
		}
		return 0
	}
	return read(`views?`), read(`likes?`), read(`repl(?:y|ies)`), read(`bookmarks?`), read(`reposts?`)
}

func requireFollowersTotal(raw json.RawMessage, label string) (analytics.FollowerCollectResult, error) {
	var parsed struct {
		Total    *int64                           `json:"total"`
		TodayNet *int64                           `json:"todayNet"`
		History  []analytics.FollowerHistoryEntry `json:"history"`
	}
	if string(raw) == "null" || json.Unmarshal(raw, &parsed) != nil || parsed.Total == nil || *parsed.Total < 0 {
		return analytics.FollowerCollectResult{}, fmt.Errorf("%s的粉丝总数没读到，请确认已登录对应后台", label)
	}
	if parsed.History == nil {
		parsed.History = []analytics.FollowerHistoryEntry{}
	}
	return analytics.FollowerCollectResult{Total: *parsed.Total, TodayNet: parsed.TodayNet, History: parsed.History}, nil
}

func collectFollowers(ctx context.Context, ex *executor, platform string) (analytics.FollowerCollectResult, error) {
	switch platform {
	case "bilibili":
		raw, err := ex.call(ctx, "bilibiliFollowersFetch")
		if err != nil {
			return analytics.FollowerCollectResult{}, err
		}
		return requireFollowersTotal(raw, "B站")
	case "douyin":
		ex.driver.Sleep(3000)
		raw, err := ex.call(ctx, "douyinFollowersFetch")
		if err != nil {
			return analytics.FollowerCollectResult{}, err
		}
		return requireFollowersTotal(raw, "抖音")
	case "xiaohongshu", "xhs":
		ex.driver.Sleep(3000)
		raw, err := ex.call(ctx, "xhsFollowersFetch")
		if err != nil {
			return analytics.FollowerCollectResult{}, err
		}
		return requireFollowersTotal(raw, "小红书")
	case "channels":
		if err := ex.driver.Evaluate(ctx, `location.href = "https://channels.weixin.qq.com/platform/statistic/follower"`, nil); err != nil {
			return analytics.FollowerCollectResult{}, err
		}
		ex.invalidate()
		// Poll until the follower total renders (was a fixed 9s sleep).
		for poll := 0; poll < 30; poll++ {
			rawText, callErr := ex.call(ctx, "channelsFollowersText")
			if callErr == nil {
				var s string
				_ = json.Unmarshal(rawText, &s)
				if strings.Contains(s, "关注者总数 |") {
					break
				}
			}
			ex.driver.Sleep(300)
		}
		if err := checkHumanGate(ctx, ex); err != nil {
			return analytics.FollowerCollectResult{}, err
		}
		text := ""
		for i := 0; i < 8; i++ {
			raw, err := ex.call(ctx, "channelsFollowersText")
			if err == nil {
				var s string
				_ = json.Unmarshal(raw, &s)
				text = s
			}
			if strings.Contains(text, "关注者总数 |") {
				break
			}
			ex.driver.Sleep(2000)
		}
		parsed := parseChannelsFollowersText(text)
		if parsed == nil {
			return analytics.FollowerCollectResult{}, fmt.Errorf("视频号关注者页数据未加载完成")
		}
		return *parsed, nil
	case "youtube":
		text := ""
		for i := 0; i < 8; i++ {
			ex.driver.Sleep(2500)
			raw, err := ex.call(ctx, "youtubeFollowersText")
			if err == nil {
				_ = json.Unmarshal(raw, &text)
			}
			if strings.Contains(text, "当前订阅人数") || strings.Contains(text, "Current subscribers") {
				break
			}
		}
		total := parseYoutubeFollowersText(text)
		if total == nil {
			return analytics.FollowerCollectResult{}, fmt.Errorf("YouTube 订阅数没读到，请打开 Studio 首页确认登录")
		}
		return analytics.FollowerCollectResult{Total: *total, History: []analytics.FollowerHistoryEntry{}}, nil
	case "x":
		text := ""
		for i := 0; i < 6; i++ {
			ex.driver.Sleep(2000)
			raw, err := ex.call(ctx, "xFollowersText")
			if err == nil {
				_ = json.Unmarshal(raw, &text)
			}
			if text != "" {
				break
			}
		}
		total := parseCountToken(strings.ReplaceAll(text, "\n", " "))
		if total == nil {
			return analytics.FollowerCollectResult{}, fmt.Errorf("X 粉丝数没读到，请打开自己的主页确认登录")
		}
		return analytics.FollowerCollectResult{Total: *total, History: []analytics.FollowerHistoryEntry{}}, nil
	default:
		return analytics.FollowerCollectResult{}, fmt.Errorf("平台「%s」暂不支持粉丝采集", platform)
	}
}

// ---------- YouTube / X single-work metrics ----------

func collectYoutubeWork(ctx context.Context, ex *executor, url, title string) (map[string]*int64, bool, error) {
	videoID := ""
	if m := mustRegexp(`youtu\.be\/([\w-]+)`).FindStringSubmatch(url); len(m) > 1 {
		videoID = m[1]
	}
	_ = ex.driver.Evaluate(ctx, `(location.href = location.href.replace(/(\/channel\/[^/]+).*/, '$1/videos/upload'), 1)`, nil)
	ex.invalidate()
	ex.driver.Sleep(10000)
	raw, err := ex.call(ctx, "youtubeWorkRead", videoID, title)
	if err != nil {
		return nil, false, err
	}
	if string(raw) == "null" {
		return nil, false, nil
	}
	var cells struct {
		Views    string `json:"views"`
		Comments string `json:"comments"`
		Likes    string `json:"likes"`
	}
	if err := json.Unmarshal(raw, &cells); err != nil {
		return nil, false, err
	}
	return map[string]*int64{
		"views": parseCountToken(cells.Views), "comments": parseCountToken(cells.Comments), "likes": parseCountToken(cells.Likes),
	}, true, nil
}

func collectXWork(ctx context.Context, ex *executor, url, detail string) (analytics.CollectedRow, bool, error) {
	readPost := func(postURL string) (*analytics.CollectedRow, error) {
		if !mustRegexp(`status\/\d+`).MatchString(postURL) {
			return nil, nil
		}
		code := fmt.Sprintf("location.href = %s", mustJSON(postURL))
		_ = ex.driver.Evaluate(ctx, code, nil)
		ex.invalidate()
		ex.driver.Sleep(10000)
		var label *string
		for i := 0; i < 5 && label == nil; i++ {
			raw, err := ex.call(ctx, "xWorkRead")
			if err == nil && string(raw) != "null" {
				var s string
				if json.Unmarshal(raw, &s) == nil && s != "" {
					label = &s
				}
			}
			if label == nil {
				ex.driver.Sleep(2000)
			}
		}
		if label == nil {
			return nil, nil
		}
		views, likes, comments, favorites, shares := parseXLabel(*label)
		return &analytics.CollectedRow{
			Views: &views, Likes: &likes, Comments: &comments, Favorites: &favorites, Shares: &shares,
			Extra: map[string]any{},
		}, nil
	}
	main, err := readPost(url)
	if err != nil {
		return analytics.CollectedRow{}, false, err
	}
	longPost := ""
	if m := mustRegexp(`长文\s*(https:\/\/x\.com\/[^\s（）()]+?\/status\/\d+)`).FindStringSubmatch(detail); len(m) > 1 {
		longPost = m[1]
	}
	if longPost == "" || longPost == url {
		if main == nil {
			return analytics.CollectedRow{}, false, nil
		}
		return *main, true, nil
	}
	ex.driver.Sleep(2000)
	linked, err := readPost(longPost)
	if err != nil {
		return analytics.CollectedRow{}, false, err
	}
	if main == nil && linked == nil {
		return analytics.CollectedRow{}, false, nil
	}
	if main == nil {
		return *linked, true, nil
	}
	if linked == nil {
		return *main, true, nil
	}
	sum := func(a, b *int64) *int64 {
		var av, bv int64
		if a != nil {
			av = *a
		}
		if b != nil {
			bv = *b
		}
		v := av + bv
		return &v
	}
	return analytics.CollectedRow{
		Views: sum(main.Views, linked.Views), Likes: sum(main.Likes, linked.Likes),
		Comments: sum(main.Comments, linked.Comments), Favorites: sum(main.Favorites, linked.Favorites),
		Shares: sum(main.Shares, linked.Shares),
		Extra:  map[string]any{"视频帖播放": deref(main.Views), "长文播放": deref(linked.Views)},
	}, true, nil
}

func deref(v *int64) any {
	if v == nil {
		return nil
	}
	return *v
}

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

func CollectYoutubeWorkForDriver(ctx context.Context, driver *ChromeCdpDriver, url, title string) (map[string]*int64, bool, error) {
	return collectYoutubeWork(ctx, newExecutor(driver), url, title)
}

func CollectXWorkForDriver(ctx context.Context, driver *ChromeCdpDriver, url, detail string) (analytics.CollectedRow, bool, error) {
	return collectXWork(ctx, newExecutor(driver), url, detail)
}

// ---------- human gate ----------

type HumanGateError struct{ Reason string }

func (e *HumanGateError) Error() string { return e.Reason }

func IsHumanGate(err error) bool {
	var target *HumanGateError
	return errorsAs(err, &target)
}

func errorsAs(err error, target **HumanGateError) bool {
	for err != nil {
		if he, ok := err.(*HumanGateError); ok {
			*target = he
			return true
		}
		type unwrapper interface{ Unwrap() error }
		u, ok := err.(unwrapper)
		if !ok {
			return false
		}
		err = u.Unwrap()
	}
	return false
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

type youtubeWorkRow struct {
	ID            *string `json:"id"`
	Title         string  `json:"title"`
	URL           *string `json:"url"`
	Views         string  `json:"views"`
	Likes         string  `json:"likes"`
	Comments      string  `json:"comments"`
	CoverURL      *string `json:"coverUrl"`
	PublishedText string  `json:"publishedText"`
}

func parseRelativeDate(text string, now time.Time) *string {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	for _, layout := range []string{"Jan 2, 2006", "January 2, 2006", "2006-01-02", time.RFC3339} {
		if t, err := time.Parse(layout, text); err == nil {
			s := t.UTC().Format("2006-01-02T15:04:05.000Z")
			return &s
		}
	}
	lower := strings.ToLower(text)
	numRe := mustRegexp(`(\d+)`)
	m := numRe.FindStringSubmatch(lower)
	if m == nil {
		return nil
	}
	n, _ := strconvAtoi(m[1])
	var delta time.Duration
	switch {
	case strings.Contains(lower, "hour") || strings.Contains(lower, "小时"):
		delta = time.Duration(n) * time.Hour
	case strings.Contains(lower, "day") || strings.Contains(lower, "天"):
		delta = time.Duration(n) * 24 * time.Hour
	case strings.Contains(lower, "week") || strings.Contains(lower, "周"):
		delta = time.Duration(n) * 7 * 24 * time.Hour
	case strings.Contains(lower, "month") || strings.Contains(lower, "月"):
		delta = time.Duration(n) * 30 * 24 * time.Hour
	case strings.Contains(lower, "year") || strings.Contains(lower, "年"):
		delta = time.Duration(n) * 365 * 24 * time.Hour
	default:
		return nil
	}
	s := now.Add(-delta).UTC().Format("2006-01-02T15:04:05.000Z")
	return &s
}

func strconvAtoi(s string) (int, error) {
	n := 0
	for _, r := range s {
		if r < '0' || r > '9' {
			return 0, fmt.Errorf("not a number")
		}
		n = n*10 + int(r-'0')
	}
	return n, nil
}

func CollectYoutubeWorks(ctx context.Context, driver *ChromeCdpDriver, channelUID string) (analytics.CollectResultRows, error) {
	ex := newExecutor(driver)
	if strings.TrimSpace(channelUID) != "" {
		uploadURL := "https://studio.youtube.com/channel/" + channelUID + "/videos/upload"
		if err := driver.OpenTarget(ctx, uploadURL); err != nil {
			return analytics.CollectResultRows{}, err
		}
		ex.invalidate()
	} else {
		_ = driver.Evaluate(ctx, `(location.href = location.href.replace(/(\/channel\/[^/]+).*/, '$1/videos/upload'), 1)`, nil)
		ex.invalidate()
		for poll := 0; poll < 33; poll++ {
			rawProbe, callErr := ex.call(ctx, "readYoutubeWorks")
			if callErr == nil {
				var probe struct {
					Rows []youtubeWorkRow `json:"rows"`
				}
				_ = json.Unmarshal(rawProbe, &probe)
				if len(probe.Rows) > 0 {
					break
				}
			}
			driver.Sleep(300)
		}
	}
	if err := checkHumanGate(ctx, ex); err != nil {
		return analytics.CollectResultRows{}, err
	}
	byID := map[string]analytics.CollectedRow{}
	previous := ""
	idle := 0
	for round := 0; round < 200; round++ {
		raw, err := ex.call(ctx, "readYoutubeWorks")
		if err != nil {
			return analytics.CollectResultRows{}, err
		}
		var page struct {
			Rows      []youtubeWorkRow `json:"rows"`
			Signature string           `json:"signature"`
		}
		if err := json.Unmarshal(raw, &page); err != nil {
			return analytics.CollectResultRows{}, err
		}
		for i := 0; i < 40 && len(page.Rows) == 0; i++ {
			driver.Sleep(250)
			raw, _ = ex.call(ctx, "readYoutubeWorks")
			_ = json.Unmarshal(raw, &page)
		}
		for _, r := range page.Rows {
			key := r.Title
			if r.ID != nil {
				key = *r.ID
			}
			extra := map[string]any{}
			if r.CoverURL != nil && *r.CoverURL != "" {
				extra["coverUrl"] = *r.CoverURL
			}
			byID[key] = analytics.CollectedRow{
				ID: r.ID, Title: r.Title, URL: r.URL,
				PublishedAt: parseRelativeDate(r.PublishedText, time.Now()),
				Views:       parseCountToken(r.Views), Likes: parseCountToken(r.Likes),
				Comments: parseCountToken(r.Comments), Extra: extra,
			}
		}
		sig := page.Signature
		if sig != "" && sig == previous {
			idle++
			if idle >= 3 {
				break
			}
		} else {
			idle = 0
		}
		previous = sig
		_, _ = ex.call(ctx, "scrollWorkList")
		driver.Sleep(1000)
	}
	return analytics.CollectResultRows{Rows: rowsFromMap(byID)}, nil
}

type xWorkRow struct {
	ID          *string `json:"id"`
	Title       string  `json:"title"`
	URL         *string `json:"url"`
	PublishedAt *string `json:"publishedAt"`
	Label       *string `json:"label"`
	CoverURL    *string `json:"coverUrl"`
}

func CollectXWorks(ctx context.Context, driver *ChromeCdpDriver, profileURL string) (analytics.CollectResultRows, error) {
	ex := newExecutor(driver)
	if err := driver.OpenTarget(ctx, profileURL); err != nil {
		return analytics.CollectResultRows{}, err
	}
	ex.invalidate()
	for poll := 0; poll < 20; poll++ {
		rawProbe, callErr := ex.call(ctx, "readXWorks")
		if callErr == nil {
			var probe struct {
				Rows []xWorkRow `json:"rows"`
			}
			_ = json.Unmarshal(rawProbe, &probe)
			if len(probe.Rows) > 0 {
				break
			}
		}
		driver.Sleep(300)
	}
	if err := checkHumanGate(ctx, ex); err != nil {
		return analytics.CollectResultRows{}, err
	}
	byID := map[string]analytics.CollectedRow{}
	previous := ""
	idle := 0
	for round := 0; round < 200; round++ {
		raw, err := ex.call(ctx, "readXWorks")
		if err != nil {
			return analytics.CollectResultRows{}, err
		}
		var page struct {
			Rows      []xWorkRow `json:"rows"`
			Signature string     `json:"signature"`
		}
		if err := json.Unmarshal(raw, &page); err != nil {
			return analytics.CollectResultRows{}, err
		}
		for i := 0; i < 40 && len(page.Rows) == 0; i++ {
			driver.Sleep(250)
			raw, _ = ex.call(ctx, "readXWorks")
			_ = json.Unmarshal(raw, &page)
		}
		for _, r := range page.Rows {
			views, likes, comments, favorites, shares := int64(0), int64(0), int64(0), int64(0), int64(0)
			if r.Label != nil {
				views, likes, comments, favorites, shares = parseXLabel(*r.Label)
			}
			extra := map[string]any{}
			if r.CoverURL != nil && *r.CoverURL != "" {
				extra["coverUrl"] = *r.CoverURL
			}
			key := r.Title
			if r.ID != nil {
				key = *r.ID
			}
			byID[key] = analytics.CollectedRow{
				ID: r.ID, Title: truncateRunes(r.Title, 500), URL: r.URL, PublishedAt: r.PublishedAt,
				Views: &views, Likes: &likes, Comments: &comments, Favorites: &favorites, Shares: &shares,
				Extra: extra,
			}
		}
		sig := page.Signature
		if sig != "" && sig == previous {
			idle++
			if idle >= 3 {
				break
			}
		} else {
			idle = 0
		}
		previous = sig
		_, _ = ex.call(ctx, "scrollWorkList")
		driver.Sleep(1000)
	}
	return analytics.CollectResultRows{Rows: rowsFromMap(byID)}, nil
}
