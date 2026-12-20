package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"mediadesk-go/internal/analytics"
)

func (s *Server) handleHotspotDigest(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	report, err := analytics.HotspotDigest(ctx, s.Store.Reader(), time.Now(), argString(args, 0))
	if errors.Is(err, analytics.ErrHotspotQuery) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", "读取热点记录失败。")
		return
	}
	writeOK(w, report)
}

func (s *Server) handleShortlistHotspot(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	id, added, err := s.ShortlistHotspot(ctx, argString(args, 0), argString(args, 1))
	if errors.Is(err, analytics.ErrStaleHotspot) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	if err != nil {
		s.writeTodayActionError(w, err)
		return
	}
	writeOK(w, todayLink{ReferenceID: id, InPool: true, Added: added})
}

func (s *Server) ShortlistHotspot(ctx context.Context, id, revision string) (string, bool, error) {
	tx, err := s.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", false, err
	}
	defer tx.Rollback()
	if err = analytics.CheckHotspot(ctx, tx, time.Now(), id, revision); err != nil {
		return "", false, err
	}
	link, err := saveTodayPick(tx, "hotspot", id, true)
	if err != nil {
		return "", false, err
	}
	return link.ReferenceID, link.Added, nil
}
