package api

import (
	"encoding/json"
	"testing"
)

func TestIsNewerVersion(t *testing.T) {
	cases := []struct {
		latest, current string
		want            bool
	}{
		{"v5.2.0", "5.1.0-go.0.1", true},
		{"5.1.0", "5.1.0-go.0.1", false},
		{"v5.1.0", "5.1.0", false},
		{"5.10.0", "5.9.9", true},
		{"5.1.1", "5.1.0", true},
		{"4.9.9", "5.1.0", false},
		{"5.1", "5.1.0", false},
		{"", "5.1.0", false},
		{"latest", "5.1.0", false},
	}
	for _, tc := range cases {
		if got := isNewerVersion(tc.latest, tc.current); got != tc.want {
			t.Fatalf("isNewerVersion(%q, %q) = %v want %v", tc.latest, tc.current, got, tc.want)
		}
	}
}

func TestSettingsUpdateStatusStoredOnly(t *testing.T) {
	handler, _ := newTestServer(t)
	env := call(t, handler, "settings.updateStatus")
	if !env.OK {
		t.Fatalf("settings.updateStatus: %+v", env.Error)
	}
	var status UpdateStatus
	if err := json.Unmarshal(env.Data, &status); err != nil {
		t.Fatal(err)
	}
	if status.CurrentVersion != "test" || status.Available || status.LatestVersion != nil {
		t.Fatalf("fresh status must be current-only: %+v", status)
	}
}
