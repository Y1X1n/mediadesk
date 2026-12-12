package api

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/store"
)

// One set of publishing credentials is shared across WeChat channels. A
// fingerprint binds a particular channel to its AppID, never its secret.
func wechatIdentity(id string) string { return fmt.Sprintf("wxapp:%x", sha256.Sum256([]byte(id))) }

var wechatConfigMu sync.Mutex

func (s *Server) parseWechatConfig(obj map[string]any) (id, secret string, err error) {
	id = strings.TrimSpace(strField(obj, "appId"))
	secret = strings.TrimSpace(strField(obj, "appSecret"))
	if id == "" || strings.ContainsAny(id, " \t\r\n") {
		return "", "", errors.New("请填写完整的公众号 AppID。")
	}
	if secret == "" {
		prev, stored, ok := s.wechatCredentials()
		if !ok || prev != id || strings.TrimSpace(stored) == "" {
			return "", "", errors.New("首次配置或更换 AppID 时，请填写对应的 AppSecret。")
		}
		secret = stored
	}
	return id, secret, nil
}

func (s *Server) saveWechatPair(id, secret string) error {
	raw, _ := json.Marshal(map[string]string{"appId": id, "appSecret": secret})
	return s.Secrets.Set("wechat-app", map[string]any{"type": "api_key", "key": string(raw)})
}

type wechatTokenCache struct {
	mu        sync.Mutex
	key       [32]byte
	token     string
	expiresAt time.Time
}

func wechatJSON(req *http.Request, dest any) error {
	client := &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	// Transport errors can include a complete URL containing credentials.
	if err != nil {
		return errors.New("无法访问公众号接口，请检查网络后重试。")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("公众号接口请求失败（HTTP %d）。", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil || json.Unmarshal(data, dest) != nil {
		return errors.New("公众号接口响应无效，请稍后重试。")
	}
	return nil
}

func (s *Server) wechatAccessToken(id, secret string, cache *wechatTokenCache) (string, error) {
	if id == "" || secret == "" {
		return "", errors.New("请先补全公众号 AppID 和 AppSecret。")
	}
	key := sha256.Sum256([]byte(id + "\x00" + secret))
	if cache != nil {
		cache.mu.Lock()
		defer cache.mu.Unlock()
		if cache.key == key && cache.token != "" && time.Now().Before(cache.expiresAt) {
			return cache.token, nil
		}
	}
	query := url.Values{"grant_type": {"client_credential"}, "appid": {id}, "secret": {secret}}
	req, err := http.NewRequest(http.MethodGet, wechatAPIBase+"/cgi-bin/token?"+query.Encode(), nil)
	if err != nil {
		return "", errors.New("公众号接口配置无效。")
	}
	var result struct {
		Token   string `json:"access_token"`
		Expires int    `json:"expires_in"`
		Code    int    `json:"errcode"`
	}
	if err := wechatJSON(req, &result); err != nil {
		return "", err
	}
	if result.Code != 0 || strings.TrimSpace(result.Token) == "" {
		return "", fmt.Errorf("公众号校验未通过（%d），请核对 AppID、AppSecret 和 IP 白名单。", result.Code)
	}
	if cache != nil {
		cache.key = key
		cache.token = result.Token
		cache.expiresAt = time.Now().Add(time.Duration(result.Expires)*time.Second - 5*time.Minute)
	}
	return result.Token, nil
}

// The daily *change* endpoint cannot establish a follower total. Accept
// only an explicit cumulative value for the requested, completed day.
func (s *Server) wechatDailyTotal(id, secret, date string) (int64, error) {
	token, err := s.wechatAccessToken(id, secret, globalWechatTokenCache)
	if err != nil {
		return 0, err
	}
	payload, _ := json.Marshal(map[string]string{"begin_date": date, "end_date": date})
	req, err := http.NewRequest(http.MethodPost, wechatAPIBase+"/datacube/getusercumulate?access_token="+url.QueryEscape(token), strings.NewReader(string(payload)))
	if err != nil {
		return 0, errors.New("公众号统计接口配置无效。")
	}
	req.Header.Set("Content-Type", "application/json")
	var result struct {
		Code int `json:"errcode"`
		List []struct {
			Date  string `json:"ref_date"`
			Count *int64 `json:"cumulate_user"`
		} `json:"list"`
	}
	if err := wechatJSON(req, &result); err != nil {
		return 0, err
	}
	if result.Code != 0 {
		globalWechatTokenCache.mu.Lock()
		if globalWechatTokenCache.token == token {
			globalWechatTokenCache.token = ""
		}
		globalWechatTokenCache.mu.Unlock()
		return 0, fmt.Errorf("公众号数据校验失败（%d），请检查统计权限后重试。", result.Code)
	}
	if len(result.List) != 1 || result.List[0].Date != date || result.List[0].Count == nil || *result.List[0].Count < 0 || *result.List[0].Count > 9007199254740991 {
		return 0, fmt.Errorf("未收到 %s 的有效累计粉丝数，未更新渠道。请稍后重试。", date)
	}
	return *result.List[0].Count, nil
}

func (s *Server) handleConnectWechat(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	name := strings.TrimSpace(strField(obj, "handleName"))
	if name == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请填写公众号名称。")
		return
	}
	wechatConfigMu.Lock()
	defer wechatConfigMu.Unlock()
	appID, secret, err := s.parseWechatConfig(obj)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	oldID, oldSecret, configured := s.wechatCredentials()
	if configured && (oldID != appID || oldSecret != secret) && obj["replaceConfig"] != true {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先确认替换本机共用的公众号配置。")
		return
	}
	identity := wechatIdentity(appID)
	id := strField(obj, "id")
	var match string
	err = s.Store.DB.QueryRow(`SELECT id FROM channel_accounts WHERE platform='wechat' AND platform_uid=? LIMIT 1`, identity).Scan(&match)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_DB", "无法核对渠道档案。")
		return
	}
	if match != "" {
		if id != "" && id != match {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "此公众号已有独立档案，请从对应账号重新连接。")
			return
		}
		id = match
	}
	ch := Channel{ID: id, Platform: "wechat"}
	if id != "" {
		ch, err = s.getChannel(id)
		if err != nil || ch.Platform != "wechat" {
			s.writeErr(w, "ERR_NOT_FOUND", "找不到该公众号档案，请刷新。")
			return
		}
		if strField(obj, "id") == "" && ch.HandleName != name {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "该 AppID 已有不同名称的渠道，请从原档案编辑。")
			return
		}
		if ch.PlatformUID != nil && *ch.PlatformUID != "" && *ch.PlatformUID != identity && *ch.PlatformUID != appID {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "该档案已有其他身份，请为另一个公众号新建独立档案。")
			return
		}
	}
	ch.HandleName = name
	if a, has := obj["accountId"]; has {
		ch.AccountID = nil
		if key, ok := a.(string); ok && key != "" {
			ch.AccountID = &key
		}
	}
	s.syncWechatTotal(w, ch, appID, secret, true)
}

func (s *Server) syncBoundWechat(w http.ResponseWriter, ch Channel) {
	wechatConfigMu.Lock()
	defer wechatConfigMu.Unlock()
	appID, secret, ok := s.wechatCredentials()
	if !ok || secret == "" || ch.AuthMode != "official_api" || ch.PlatformUID == nil || *ch.PlatformUID != wechatIdentity(appID) {
		s.writeErr(w, "ERR_PROVIDER_AUTH", "此渠道未验证、已断开或与本机配置不符。请点编辑，重新验证对应公众号。")
		return
	}
	s.syncWechatTotal(w, ch, appID, secret, false)
}

func (s *Server) syncWechatTotal(w http.ResponseWriter, ch Channel, appID, secret string, connect bool) {
	day := store.LocalDateString(time.Now().In(time.FixedZone("CST", 8*3600)).AddDate(0, 0, -1))
	n, err := s.wechatDailyTotal(appID, secret, day)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	tx, err := s.Store.DB.Begin()
	if err != nil {
		s.writeErr(w, "ERR_DB", "无法写入渠道。")
		return
	}
	defer tx.Rollback()
	now := store.NowISO()
	dbFailure := func() { s.writeErr(w, "ERR_DB", "渠道已变更或写入失败，请刷新后重试。") }
	if ch.ID == "" {
		ch.ID = newUUID()
		_, err = tx.Exec(`INSERT INTO channel_accounts(id,platform,account_id,handle_name,platform_uid,followers,auth_mode,last_synced_at,created_at,updated_at) VALUES (?,'wechat',?,?,?,?,'official_api',?,?,?)`, ch.ID, ch.AccountID, ch.HandleName, wechatIdentity(appID), n, now, now, now)
	} else {
		var changed sql.Result
		// A newer same-account manual value takes precedence over yesterday's total.
		changed, err = tx.Exec(`UPDATE channel_accounts SET account_id=?,handle_name=?,platform_uid=?,auth_mode='official_api',last_synced_at=?,updated_at=?,
    followers=COALESCE((SELECT followers FROM channel_daily_snapshots WHERE channel_account_id=? AND stat_date>? AND stat_date<=? AND date(stat_date,'+0 days')=stat_date AND followers IS NOT NULL ORDER BY stat_date DESC LIMIT 1),?)
    WHERE id=? AND platform='wechat' AND updated_at=? AND auth_mode=?`, ch.AccountID, ch.HandleName, wechatIdentity(appID), now, now, ch.ID, day, store.LocalDateString(time.Now()), n, ch.ID, ch.UpdatedAt, ch.AuthMode)
		if err == nil {
			if count, e := changed.RowsAffected(); e != nil || count != 1 {
				dbFailure()
				return
			}
		}
	}
	if err != nil {
		dbFailure()
		return
	}
	sn, err := scanSnapshot(tx.QueryRow(`INSERT INTO channel_daily_snapshots (id,channel_account_id,stat_date,followers,created_at) VALUES(?,?,?,?,?) ON CONFLICT(channel_account_id,stat_date) DO UPDATE SET followers=excluded.followers RETURNING `+snapshotColumns, newUUID(), ch.ID, day, n, now))
	if err != nil {
		dbFailure()
		return
	}
	saved, err := s.scanChannel(tx.QueryRow(`SELECT `+channelColumns+` FROM channel_accounts WHERE id=?`, ch.ID))
	if err != nil {
		dbFailure()
		return
	}
	var old map[string]any
	if connect {
		old, _ = s.Secrets.Get("wechat-app")
		if err = s.saveWechatPair(appID, secret); err != nil {
			s.writeErr(w, "ERR_IO", "本机配置保存失败，未写入渠道。")
			return
		}
	}
	if err = tx.Commit(); err != nil {
		if connect {
			if old == nil {
				err = s.Secrets.Delete("wechat-app")
			} else {
				err = s.Secrets.Set("wechat-app", old)
			}
			if err != nil {
				s.writeErr(w, "ERR_IO", "渠道写入失败，且未能还原本机配置。请检查发布页公众号配置。")
				return
			}
		}
		dbFailure()
		return
	}
	writeOK(w, map[string]any{"account": saved, "snapshot": sn})
}
