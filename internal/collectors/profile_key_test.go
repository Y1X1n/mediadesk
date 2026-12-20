package collectors

import (
	"testing"

	"mediadesk-go/internal/store"
)

func TestDriversShareOnePortalProfilePerPlatform(t *testing.T) {
	ws := t.TempDir()
	st, err := store.Open(ws)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := NewService(st, nil, t.TempDir())
	portal := CollectionKey(ws, "portal", "douyin")
	if got := svc.profileKeyFor("portal", "douyin"); got != portal {
		t.Fatalf("portal profile key changed: %s", got)
	}
	if got := svc.profileKeyFor("douyin", "channel-1"); got != portal {
		t.Fatalf("channel collection must reuse the portal login profile: %s", got)
	}
	if got := svc.profileKeyFor("benchmark", "missing-creator"); got == portal {
		t.Fatalf("unknown creator must not map to a portal profile: %s", got)
	}
	now := store.NowISO()
	if _, err := st.DB.Exec(`INSERT INTO tracked_creators(id,platform,uid,name,profile_url,created_at,updated_at)
		VALUES('c1','douyin','u1','测试博主','https://www.douyin.com/user/MS4wLjABAAAA',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if got := svc.profileKeyFor("benchmark", "c1"); got != portal {
		t.Fatalf("benchmark collection must reuse the portal login profile: %s", got)
	}
	if svc.driverKeyFor("portal", "douyin") != svc.driverKeyFor("douyin", "channel-1") ||
		svc.driverKeyFor("benchmark", "c1") != svc.driverKeyFor("portal", "douyin") {
		t.Fatal("driver cache keys must match for the shared profile")
	}
	portalDriver := svc.driverFor("portal", "douyin")
	if svc.driverFor("douyin", "channel-1") != portalDriver || svc.driverFor("benchmark", "c1") != portalDriver {
		t.Fatal("all roles of a platform must share one Chrome driver instance")
	}
	other := svc.driverFor("portal", "channels")
	if other == portalDriver {
		t.Fatal("different platforms must not share a driver")
	}
}
