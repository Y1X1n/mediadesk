package collectors

import (
	"testing"
	"time"
)

func TestParseRelativeDate(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	cases := []struct {
		in   string
		want string // prefix of formatted result; empty means nil
	}{
		{"Jan 5, 2024", "2024-01-05"},
		{"2024-03-04", "2024-03-04"},
		{"3 days ago", "2026-12-07"},
		{"2 weeks ago", "2026-11-26"},
		{"5 hours ago", "2026-12-10"},
		{"昨天", ""}, // 无数字 → nil，不猜
		{"", ""},
	}
	for _, tc := range cases {
		got := parseRelativeDate(tc.in, now)
		if tc.want == "" {
			if got != nil {
				t.Fatalf("%q: expected nil, got %s", tc.in, *got)
			}
			continue
		}
		if got == nil || (*got)[:10] != tc.want {
			t.Fatalf("%q: expected %s*, got %v", tc.in, tc.want, got)
		}
	}
}
