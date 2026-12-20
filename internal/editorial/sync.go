package editorial

import (
	"context"
	"database/sql"
	"errors"
	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/store"
	"slices"
	"strings"
)

const SyncJob = "intel_sync"

type SyncLine struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Role     string `json:"role"`
	Platform string `json:"platform"`
	LastSync string `json:"lastSync,omitempty"`
	Reason   string `json:"reason,omitempty"`
	State    string `json:"state,omitempty"`
	Updated  string `json:"updated,omitempty"`
	Message  string `json:"message,omitempty"`
}
type Collection struct {
	Lines   []SyncLine                 `json:"lines"`
	Running bool                       `json:"running"`
	Ranks   map[string]analytics.Trend `json:"ranks"`
	Times   []string                   `json:"times"`
}
type queryReader interface {
	QueryRow(string, ...any) *sql.Row
}

func syncLines(db queryReader, p Profile) ([]SyncLine, error) {
	lines := []SyncLine{}
	var last string
	if slices.Contains(p.Platforms, "douyin") {
		v := SyncLine{ID: "news", Role: "news", Platform: "douyin", Name: "抖音热榜"}
		var enabled bool
		err := db.QueryRow("SELECT enabled,coalesce(last_fetched_at,'') FROM news_feeds WHERE id='hotspot-douyin' AND category='hotspot-douyin'").Scan(&enabled, &last)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		if err == nil && !enabled {
			v.Reason = "热榜已停用"
		}
		v.LastSync = last
		lines = append(lines, v)
	}
	seen := map[string]bool{}
	for _, id := range p.Accounts {
		role, key, ok := strings.Cut(id, ":")
		if !ok || seen[id] {
			continue
		}
		seen[id] = true
		v := SyncLine{ID: id, Role: role}
		var address string
		q := ""
		switch role {
		case "creator":
			q = "SELECT name,platform,coalesce(last_synced_at,''),coalesce(profile_url,'') FROM tracked_creators WHERE id=? AND " + store.CreatorCanCollect
		case "channel":
			q = "SELECT handle_name,platform,coalesce(last_synced_at,''),coalesce(auth_mode,'') FROM channel_accounts WHERE id=?"
		default:
			continue
		}
		err := db.QueryRow(q, key).Scan(&v.Name, &v.Platform, &v.LastSync, &address)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if !slices.Contains(p.Platforms, v.Platform) {
			continue
		}
		switch {
		case v.Platform != "douyin":
			v.Reason = "使用账号库或导入更新"
		case role == "channel" && address != "douyin_open":
			v.Reason = "需绑定抖音开放平台"
		case role == "creator" && !store.DouyinProfile.MatchString(address):
			v.Reason = "需补充抖音主页链接"
		}
		lines = append(lines, v)
	}
	return lines, nil
}

const runningSync = "SELECT EXISTS(SELECT 1 FROM jobs WHERE source_id=? AND type IN ('intel_sync','editorial_refresh') AND state IN ('queued','running'))"

func queueSync(tx *sql.Tx, t *Track, job store.Job, kind, one string, selected []string) error {
	var busy bool
	if err := tx.QueryRow(runningSync, t.Profile.ID).Scan(&busy); err != nil {
		return err
	}
	if busy {
		return invalid("本赛道正在采集，请等待当前任务完成")
	}
	lines, err := syncLines(tx, t.Profile)
	if err != nil {
		return err
	}
	items := []store.JobItem{}
	for _, v := range lines {
		if v.Reason != "" {
			continue
		}
		if len(selected) > 0 && !slices.Contains(selected, v.ID) {
			continue
		}
		if job.Type != SyncJob {
			if one != "" && one != v.ID {
				continue
			}
			if kind != "" && (kind == "news") != (v.ID == "news") {
				continue
			}
		}
		items = append(items, store.JobItem{WorkID: v.ID, Title: v.Name})
	}
	if (job.Type == SyncJob || len(selected) > 0) && len(items) != len(selected) {
		return invalid("来源已改变或不允许同步，请重新核对")
	}
	if len(items) == 0 {
		return invalid("当前选择没有可同步来源，请检查账号、平台和热榜设置")
	}
	return store.QueueItems(tx, job, items)
}

func (s *Service) collection(t *Track, sources []Source) (*Collection, error) {
	lines, err := syncLines(s.DB, t.Profile)
	if err != nil {
		return nil, err
	}
	c := &Collection{Lines: lines, Ranks: map[string]analytics.Trend{}, Times: []string{}}
	if err = s.DB.QueryRow(runningSync, t.Profile.ID).Scan(&c.Running); err != nil {
		return nil, err
	}
	for i := range c.Lines {
		v := &c.Lines[i]
		var job string
		err = s.DB.QueryRow(`SELECT j.state,i.status,i.updated_at,i.error FROM job_items i JOIN jobs j ON j.id=i.job_id
   WHERE j.source_id=? AND j.type IN ('intel_sync','editorial_refresh') AND i.work_id=?
   ORDER BY j.rowid DESC LIMIT 1`, t.Profile.ID, v.ID).Scan(&job, &v.State, &v.Updated, &v.Message)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		if job != "" && job != "queued" && job != "running" && (v.State == "running" || v.State == "queued") {
			v.State = "interrupted"
			v.Message = "上次采集未完成"
		}
	}
	if !slices.Contains(t.Profile.Platforms, "douyin") {
		return c, nil
	}
	if !slices.ContainsFunc(lines, func(l SyncLine) bool { return l.ID == "news" && l.Reason == "" }) {
		return c, nil
	}
	return c, s.addRanks(c, sources)
}

func (s *Service) addRanks(c *Collection, sources []Source) error {
	entries, times, err := (&store.Store{DB: s.DB}).FeedHistory(context.Background(), "hotspot-douyin")
	if err != nil {
		return err
	}
	c.Times = times
	c.Ranks = map[string]analytics.Trend{}
	active := materialMap(sources)
	for _, rank := range analytics.Trends(entries) {
		key := "news:" + rank.ID
		if m, ok := active[key]; ok && rank.Position > 0 && m.Platform == "douyin" && m.Title == rank.Title && m.URL == rank.URL {
			c.Ranks[key] = rank
		}
	}
	return nil
}

func (s *Service) CanSync(j store.Job, source string) bool {
	t, err := s.load(j.SourceID)
	if err != nil {
		return false
	}
	switch j.Type {
	case SyncJob:
		if j.IdempotencyKey != "intel/"+hash(t.Profile)+"/"+j.ID {
			return false
		}
	case "editorial_refresh":
		if !s.CollectionAllowed(j.SourceID, j.ID) {
			return false
		}
	default:
		return false
	}
	var selected bool
	if err = s.DB.QueryRow("SELECT EXISTS(SELECT 1 FROM job_items WHERE job_id=? AND work_id=?)", j.ID, source).Scan(&selected); err != nil || !selected {
		return false
	}
	lines, err := syncLines(s.DB, t.Profile)
	return err == nil && slices.ContainsFunc(lines, func(l SyncLine) bool { return l.ID == source && l.Reason == "" })
}
