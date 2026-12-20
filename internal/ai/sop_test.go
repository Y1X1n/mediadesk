package ai

import (
	"context"
	"strings"
	"testing"

	"mediadesk-go/internal/playbook"
)

func TestSOPFallbackAndOverride(t *testing.T) {
	s := &Service{}
	if got := s.GlobalSOP(); got.Version == 0 || len(got.Structures) == 0 {
		t.Fatal("nil-store SOP should fall back to defaults")
	}
	if s.sopPrefix() != "" {
		t.Fatal("nil-store prefix must be empty (no panic)")
	}
	custom := playbook.DefaultProductRules()
	custom.Notes = "测试补充规则"
	text := s.SOPTextFor(&custom)
	if !strings.Contains(text, "测试补充规则") {
		t.Fatalf("override not honored:\n%s", text)
	}
	ctx := WithSOP(context.Background(), &custom)
	if got := s.sopPrefixCtx(ctx); !strings.Contains(got, "测试补充规则") {
		t.Fatalf("context SOP override not honored:\n%s", got)
	}
	if got := s.sopPrefixCtx(context.Background()); got != "" {
		t.Fatalf("nil-store without override must be empty, got %q", got)
	}
}