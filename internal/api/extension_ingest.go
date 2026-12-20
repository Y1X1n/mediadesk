package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

func (s *Server) defaultProductID() string {
	rows, err := s.Store.ListPlaybookProducts("")
	if err != nil || len(rows) == 0 {
		return ""
	}
	return rows[0].ID
}

func normalizedComments(raw any) []string {
	out := []string{}
	seen := map[string]bool{}
	add := func(s string) {
		s = strings.TrimSpace(s)
		if s == "" || seen[s] {
			return
		}
		seen[s] = true
		out = append(out, s)
	}
	switch v := raw.(type) {
	case string:
		for _, line := range strings.Split(v, "\n") {
			add(line)
		}
	case []any:
		for _, item := range v {
			switch it := item.(type) {
			case string:
				add(it)
			case map[string]any:
				for _, key := range []string{"text", "content", "comment", "message"} {
					if s, ok := it[key].(string); ok && strings.TrimSpace(s) != "" {
						add(s)
						break
					}
				}
			}
		}
	case []string:
		for _, s := range v {
			add(s)
		}
	}
	return out
}

func mergeLines(existing string, incoming []string) (string, int, int) {
	seen := map[string]bool{}
	lines := []string{}
	for _, line := range strings.Split(existing, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || seen[line] {
			continue
		}
		seen[line] = true
		lines = append(lines, line)
	}
	added, duplicated := 0, 0
	for _, line := range incoming {
		if seen[line] {
			duplicated++
			continue
		}
		seen[line] = true
		lines = append(lines, line)
		added++
	}
	return strings.Join(lines, "\n"), added, duplicated
}

func workString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k].(string); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// handleExtensionIngest receives structured JSON entries pushed by the local
// Chrome extension and stores them idempotently by external_id / url.
func (s *Server) handleExtensionIngest(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	sourceType := strings.TrimSpace(strFieldDef(obj, "sourceType", "radar_drop"))
	platform := normalizePlaybookPlatform(strField(obj, "platform"))
	productID := strings.TrimSpace(strField(obj, "productId"))
	if productID == "" {
		productID = s.defaultProductID()
	}
	if productID != "" {
		if _, err := s.Store.GetPlaybookProduct(productID); err != nil {
			productID = ""
		}
	}
	now := store.NowISO()
	url := strings.TrimSpace(strField(obj, "url"))
	title := strings.TrimSpace(strField(obj, "title"))
	externalID := strings.TrimSpace(strField(obj, "externalId"))
	handle := strings.TrimSpace(strField(obj, "accountHandle"))
	if handle == "" {
		handle = strings.TrimSpace(strField(obj, "handle"))
	}
	var metrics map[string]any
	if m, ok := obj["metrics"].(map[string]any); ok {
		metrics = m
	} else {
		metrics = map[string]any{}
	}
	metricsJSON, _ := json.Marshal(metrics)

	switch sourceType {
	case "radar_drop":
		if title == "" {
			title = url
		}
		if title == "" {
			title = "跨类目刷感参考片"
		}
		comments := normalizedComments(obj["comments"])
		commentsText := strings.Join(comments, "\n")
		if externalID != "" {
			if id, ok := s.Store.FindPlaybookRefByExternalID(productID, platform, externalID); ok {
				if row, err := s.Store.GetPlaybookReference(id); err == nil {
					writeOK(w, map[string]any{"reference": refRowToDTO(row), "deduped": true, "dispatched": false})
					return
				}
			}
		}
		if url != "" {
			if id, ok := s.Store.FindPlaybookRefByURL(url); ok {
				if row, err := s.Store.GetPlaybookReference(id); err == nil {
					writeOK(w, map[string]any{"reference": refRowToDTO(row), "deduped": true, "dispatched": false})
					return
				}
			}
		}
		var pidPtr *string
		if productID != "" {
			p := productID
			pidPtr = &p
		}
		row := store.PlaybookRefRow{
			ID: newUUID(), ProductID: pidPtr, Tier: "cross_category", Platform: platform,
			Title: title, Author: handle, URL: url, ExternalID: externalID,
			Transcript: strings.TrimSpace(strField(obj, "transcript")), CommentsText: commentsText,
			MetricsJSON: string(metricsJSON), ShellStatus: "pending", MatchScore: 80,
			ShellReason: "扩展 1 秒投递的跨类目刷感参考片，等待 AI 5 层骨相拆片",
			CreatedAt:   now, UpdatedAt: now,
		}
		if err := s.Store.InsertPlaybookReference(row); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		dispatched := false
		if productID != "" && s.AI != nil {
			if setup := s.AI.UtilitySetup(); setup.Target != nil && setup.Target.Proof != "" {
				dispatched = s.dispatchCrossMigrateAsync(row.ID, productID, setup.Target.Proof)
			}
		}
		s.Broadcast("dropzone-event", map[string]any{
			"action": "extension_radar_drop", "referenceId": row.ID, "title": row.Title, "dispatched": dispatched,
		})
		writeOK(w, map[string]any{"reference": refRowToDTO(row), "deduped": false, "dispatched": dispatched})

	case "account_works":
		if productID == "" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先创建商品档案后再采集对标账号作品。")
			return
		}
		if handle == "" {
			handle = strings.TrimSpace(strField(obj, "author"))
		}
		if handle == "" {
			handle = "captured_account"
		}
		accounts, _ := s.Store.ListPlaybookAccounts(productID, "")
		var acc *store.PlaybookAccountRow
		for i := range accounts {
			if accounts[i].Platform == platform && (accounts[i].Handle == handle || accounts[i].DisplayName == handle) {
				acc = &accounts[i]
				break
			}
		}
		createdAccount := false
		if acc == nil {
			display := strings.TrimSpace(strField(obj, "accountName"))
			if display == "" {
				display = handle
			}
			row := store.PlaybookAccountRow{
				ID: newUUID(), ProductID: productID, Platform: platform, PoolGroup: "core_peer",
				Handle: handle, DisplayName: display, ProfileURL: strings.TrimSpace(strField(obj, "profileUrl")),
				Grade: "pending", CTJSON: "{}", RecentWorksJSON: "[]", CreatedAt: now, UpdatedAt: now,
			}
			acc = &row
			createdAccount = true
		}
		if acc == nil {
			s.writeErr(w, "ERR_DB", "无法保存对标账号。")
			return
		}
		if f, ok := numField(metrics, "followers"); ok && f > 0 {
			acc.FollowerCount = int64(f)
		}
		var existingWorks []any
		_ = json.Unmarshal([]byte(acc.RecentWorksJSON), &existingWorks)
		seenWork := map[string]bool{}
		for _, item := range existingWorks {
			if m, ok := item.(map[string]any); ok {
				key := workString(m, "externalId", "id", "aweme_id", "item_id", "url")
				if key != "" {
					seenWork[key] = true
				}
			}
		}
		incomingWorks, _ := obj["works"].([]any)
		stored, workDup, refsCreated, refsDedup := 0, 0, 0, 0
		for _, rawWork := range incomingWorks {
			wm, ok := rawWork.(map[string]any)
			if !ok {
				continue
			}
			extID := workString(wm, "externalId", "id", "aweme_id", "item_id")
			wURL := workString(wm, "url", "share_url", "webUrl")
			wTitle := workString(wm, "title", "desc", "text", "caption")
			key := extID
			if key == "" {
				key = wURL
			}
			if key == "" {
				key = wTitle
			}
			if key == "" {
				continue
			}
			workMetric := map[string]any{}
			for _, k := range []string{"views", "likes", "comments", "collects", "shares", "publishedAt"} {
				if v, ok := wm[k]; ok {
					workMetric[k] = v
				}
			}
			if _, ok := wm["stats"]; ok {
				workMetric["stats"] = wm["stats"]
			}
			metricBytes, _ := json.Marshal(workMetric)
			refDup := false
			var refID string
			if extID != "" {
				if id, ok := s.Store.FindPlaybookRefByExternalID(productID, platform, extID); ok {
					refDup, refID = true, id
				}
			}
			if !refDup && wURL != "" {
				if id, ok := s.Store.FindPlaybookRefByURL(wURL); ok {
					refDup, refID = true, id
				}
			}
			if refDup {
				refsDedup++
			} else if wTitle != "" || wURL != "" {
				if wTitle == "" {
					wTitle = wURL
				}
				pid := productID
				refRow := store.PlaybookRefRow{
					ID: newUUID(), ProductID: &pid, Tier: "competitor", Platform: platform,
					Title: wTitle, Author: acc.DisplayName, URL: wURL, ExternalID: extID,
					Transcript: workString(wm, "transcript"), MetricsJSON: string(metricBytes),
					ShellStatus: "pending", MatchScore: 0, CreatedAt: now, UpdatedAt: now,
				}
				if err := s.Store.InsertPlaybookReference(refRow); err == nil {
					refsCreated++
					refID = refRow.ID
				}
			}
			if seenWork[key] {
				workDup++
				continue
			}
			seenWork[key] = true
			entry := map[string]any{
				"externalId": extID, "url": wURL, "title": wTitle,
				"views": wm["views"], "likes": wm["likes"], "comments": wm["comments"],
				"collects": wm["collects"], "shares": wm["shares"], "publishedAt": wm["publishedAt"],
				"referenceId": refID,
			}
			existingWorks = append(existingWorks, entry)
			stored++
		}
		if len(existingWorks) > 50 {
			existingWorks = existingWorks[len(existingWorks)-50:]
		}
		worksBytes, _ := json.Marshal(existingWorks)
		acc.RecentWorksJSON = string(worksBytes)
		acc.UpdatedAt = now
		var err error
		if createdAccount {
			err = s.Store.InsertPlaybookAccount(*acc)
		} else {
			err = s.Store.UpdatePlaybookAccount(*acc)
		}
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		writeOK(w, map[string]any{
			"account": accountRowToDTO(*acc), "worksStored": stored, "worksDeduped": workDup,
			"referencesCreated": refsCreated, "referencesDeduped": refsDedup, "deduped": stored == 0,
		})

	case "comments":
		comments := normalizedComments(obj["comments"])
		if len(comments) == 0 {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "没有可入库的热评内容。")
			return
		}
		var row store.PlaybookRefRow
		found := false
		if externalID != "" {
			if id, ok := s.Store.FindPlaybookRefByExternalID(productID, platform, externalID); ok {
				if r, err := s.Store.GetPlaybookReference(id); err == nil {
					row, found = r, true
				}
			}
		}
		if !found && url != "" {
			if id, ok := s.Store.FindPlaybookRefByURL(url); ok {
				if r, err := s.Store.GetPlaybookReference(id); err == nil {
					row, found = r, true
				}
			}
		}
		if !found {
			if title == "" {
				title = url
			}
			if title == "" {
				title = "热评采集 · " + now
			}
			var pidPtr *string
			if productID != "" {
				p := productID
				pidPtr = &p
			}
			row = store.PlaybookRefRow{
				ID: newUUID(), ProductID: pidPtr, Tier: "competitor", Platform: platform,
				Title: title, Author: handle, URL: url, ExternalID: externalID,
				MetricsJSON: "{}", ShellStatus: "pending", CreatedAt: now, UpdatedAt: now,
			}
		}
		merged, added, dup := mergeLines(row.CommentsText, comments)
		row.CommentsText = merged
		row.UpdatedAt = now
		var err error
		if found {
			err = s.Store.UpdatePlaybookReference(row)
		} else {
			err = s.Store.InsertPlaybookReference(row)
		}
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		writeOK(w, map[string]any{"reference": refRowToDTO(row), "commentsStored": added, "commentsDeduped": dup, "deduped": added == 0})

	case "creator_metrics":
		if productID == "" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先创建商品档案后再采集后台数据。")
			return
		}
		if handle == "" {
			handle = "captured_account"
		}
		accounts, _ := s.Store.ListPlaybookAccounts(productID, "")
		var acc *store.PlaybookAccountRow
		for i := range accounts {
			if accounts[i].Platform == platform && (accounts[i].Handle == handle || accounts[i].DisplayName == handle) {
				acc = &accounts[i]
				break
			}
		}
		created := false
		if acc == nil {
			display := strings.TrimSpace(strField(obj, "accountName"))
			if display == "" {
				display = handle
			}
			row := store.PlaybookAccountRow{
				ID: newUUID(), ProductID: productID, Platform: platform, PoolGroup: "core_peer",
				Handle: handle, DisplayName: display, Grade: "pending", CTJSON: "{}",
				RecentWorksJSON: "[]", CreatedAt: now, UpdatedAt: now,
			}
			acc = &row
			created = true
		}
		if f, ok := numField(metrics, "followers"); ok {
			acc.FollowerCount = int64(f)
		}
		note := strings.TrimSpace(strField(metrics, "summary"))
		if note == "" {
			note = "最近后台指标：" + string(metricsJSON)
		}
		if !strings.Contains(acc.Notes, note) {
			if acc.Notes != "" {
				acc.Notes += "\n"
			}
			acc.Notes += truncateText(note, 400)
		}
		acc.UpdatedAt = now
		var err error
		if created {
			err = s.Store.InsertPlaybookAccount(*acc)
		} else {
			err = s.Store.UpdatePlaybookAccount(*acc)
		}
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		writeOK(w, map[string]any{"account": accountRowToDTO(*acc), "metrics": metrics, "deduped": false})

	case "channel_works":
		if s.Analytics == nil {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "账号数据服务未启用。")
			return
		}
		if handle == "" {
			handle = strings.TrimSpace(strField(obj, "author"))
		}
		if handle == "" {
			handle = "captured_account"
		}
		display := strings.TrimSpace(strField(obj, "accountName"))
		if display == "" {
			display = handle
		}
		channelID := strings.TrimSpace(strField(obj, "channelId"))
		var channel Channel
		if channelID != "" {
			if c, err := s.getChannel(channelID); err == nil {
				channel = c
			}
		}
		if channel.ID == "" {
			if rows, err := s.listChannels(); err == nil {
				for _, c := range rows {
					if c.Platform == platform && (c.HandleName == handle || c.HandleName == display || (c.PlatformUID != nil && *c.PlatformUID == handle)) {
						channel = c
						break
					}
				}
			}
		}
		createdChannel := false
		if channel.ID == "" {
			channelID = newUUID()
			if _, err := s.Store.DB.Exec(
				`INSERT INTO channel_accounts (id, account_id, platform, handle_name, platform_uid, profile_url, followers, total_reads, total_plays, diagnosis_json, last_synced_at, created_at, updated_at, auth_mode, avatar_url, oauth_expires_at, total_likes)
				 VALUES (?, NULL, ?, ?, NULL, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, 'extension', NULL, NULL, NULL)`,
				channelID, platform, display, strFieldPtr(obj, "profileUrl"), now, now); err != nil {
				s.writeErr(w, "ERR_DB", err.Error())
				return
			}
			createdChannel = true
		} else {
			channelID = channel.ID
		}
		incoming, _ := obj["works"].([]any)
		rows := make([]map[string]any, 0, len(incoming))
		for _, raw := range incoming {
			wm, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			title := workString(wm, "title", "desc", "text", "caption")
			if title == "" {
				continue
			}
			row := map[string]any{"title": title}
			if id := workString(wm, "externalId", "id", "aweme_id", "item_id"); id != "" {
				row["id"] = id
			}
			if u := workString(wm, "url", "share_url", "webUrl"); strings.HasPrefix(u, "https://") {
				row["url"] = u
			}
			if pa := workString(wm, "publishedAt"); pa != "" {
				if t, err := time.Parse(time.RFC3339Nano, pa); err == nil {
					row["publishedAt"] = t.UTC().Format(time.RFC3339Nano)
				}
			}
			for _, k := range []string{"views", "likes", "comments", "shares"} {
				if v, ok := wm[k]; ok {
					row[k] = v
				}
			}
			if v, ok := wm["collects"]; ok {
				row["favorites"] = v
			}
			extra := map[string]any{}
			if c := workString(wm, "coverUrl"); c != "" {
				extra["coverUrl"] = c
			}
			if d, ok := numField(wm, "durationSec"); ok && d > 0 {
				extra["durationSec"] = int64(d)
			}
			if len(extra) > 0 {
				row["extra"] = extra
			}
			rows = append(rows, row)
		}
		if len(rows) == 0 {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "没有可入库的作品，请在作品列表页采集。")
			return
		}
		var followers *int64
		if f, ok := numField(metrics, "followers"); ok && f >= 0 {
			v := int64(f)
			followers = &v
		}
		var uid *string
		if u := strings.TrimSpace(strField(obj, "platformUid")); u != "" && allDigits(u) && len(u) <= 20 {
			uid = &u
		}
		count, _, err := s.Analytics.SaveCollectedChannelWorks(channelID, rows, followers, uid, time.Now())
		if err != nil {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
			return
		}
		ch, _ := s.getChannel(channelID)
		s.Broadcast("channel-works-event", map[string]any{"channelId": channelID, "count": count})
		writeOK(w, map[string]any{
			"channel": ch, "worksStored": count, "createdChannel": createdChannel, "deduped": count == 0,
		})

	default:
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "不支持的采集条目类型："+sourceType)
	}
}

func allDigits(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return len(s) > 0
}
