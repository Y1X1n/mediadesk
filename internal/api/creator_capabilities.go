package api

import (
	"net/http"

	"mediadesk-go/internal/corpus"
)

const (
	creatorWorkHistory = "history"
	creatorWorkHidden  = "hidden"
	creatorWorkImport  = "import"
	creatorWorkProfile = "needs-profile"
	creatorWorkSync    = "sync"
)

func (s *Server) handleCreatorsCapabilities(w http.ResponseWriter) {
	writeOK(w, []string{corpus.Douyin, corpus.Channels, corpus.TikTok, corpus.X})
}

func (s *Server) creatorWorkAccess(creator Creator) string {
	switch {
	case !corpus.IsPlatform(creator.Platform):
		return creatorWorkHistory
	case creator.Hidden:
		return creatorWorkHidden
	case creator.Platform != corpus.Douyin || s.Collector == nil:
		return creatorWorkImport
	case creator.ProfileURL == nil || !douyinProfileRe.MatchString(*creator.ProfileURL):
		return creatorWorkProfile
	default:
		return creatorWorkSync
	}
}
