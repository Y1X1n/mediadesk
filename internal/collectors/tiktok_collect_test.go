package collectors

import "testing"

func TestTikTokCollectorRegistrationAndNormalization(t *testing.T) {
	if PlatformURLs["tiktok"] == "" || PortalURLs["tiktok"] == "" || len(PortalDomains["tiktok"]) == 0 {
		t.Fatal("tiktok collector endpoints must be registered")
	}
	rows := normalizeTikTokRows([]tiktokRawRow{
		{
			ID: "7412345678901234567", Title: "40cm Christmas ornament hallway test",
			URL:           "https://www.tiktok.com/@demo/video/7412345678901234567",
			PublishedText: "2026-12-10", ViewsText: "12.5K", LikesText: "840", CommentsText: "32", SharesText: "19",
		},
		{ID: "7412345678901234567", Title: "duplicate"},
	})
	if len(rows) != 1 || rows[0].Views == nil || *rows[0].Views != 12500 || rows[0].PublishedAt == nil {
		t.Fatalf("unexpected normalized tiktok rows: %+v", rows)
	}
}
