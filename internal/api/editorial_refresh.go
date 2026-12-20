package api

import (
	"context"
	"errors"
	"strings"
	"time"

	"mediadesk-go/internal/openchannel"
	"mediadesk-go/internal/store"
)

func (s *Server) RefreshEditorial(ctx context.Context, job store.Job, item store.JobItem) error {
	if !s.Editorial().CanSync(job, item.WorkID) {
		return errors.New("研究已取消或授权范围发生变化")
	}
	ctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
	defer cancel()
	if item.WorkID == "news" {
		if err := s.ensureHotspotSources(); err != nil {
			return errors.New("读取热榜配置失败")
		}
		f, err := s.getNewsFeed("hotspot-douyin")
		if err != nil || !f.Enabled || f.Category != "hotspot-douyin" {
			return errors.New("抖音热榜未启用")
		}
		matched := false
		for _, src := range hotspotSources {
			if src.Key == "douyin" && f.URL == src.URL {
				matched = true
			}
		}
		if !matched {
			return errors.New("热榜地址已变更")
		}
		if _, busy := s.feedRuns.LoadOrStore(f.ID, true); busy {
			return errors.New("正在刷新，请稍后重试")
		}
		defer s.feedRuns.Delete(f.ID)
		if out := s.collectFeed(ctx, f, true); out.failure != "" {
			return errors.New("热榜更新失败，请核对来源和网络")
		}
		return nil
	}
	if key, ok := strings.CutPrefix(item.WorkID, "channel:"); ok {
		return openchannel.Sync(ctx, s.Store, key)
	}
	key, ok := strings.CutPrefix(item.WorkID, "creator:")
	if !ok {
		return errors.New("未知来源")
	}
	creator, err := s.getCreator(key)
	if err != nil || s.creatorWorkAccess(creator) != creatorWorkSync {
		return errors.New("请核对对标账号与主页链接")
	}
	_, _, _, attempted, err := s.syncDouyinCreatorViaDL(ctx, creator)
	if !attempted {
		return errors.New("同步器未安装或登录已过期")
	}
	if err != nil {
		return errors.New("作品同步失败，请核对登录与网络")
	}
	return nil
}
