package ai

import (
	"context"

	"mediadesk-go/internal/playbook"
)

// sopSettingKey stores the global editable SOP rule set. Generative AI reads it
// before every content call so output follows the user's rules, not hardcoded
// prompt habits. Per-product rules (规则中心) override via SOPTextFor.
const sopSettingKey = "sop.rules"

// GlobalSOP returns the stored global SOP rules, falling back to defaults.
func (s *Service) GlobalSOP() playbook.ProductRules {
	if s.Store == nil {
		return playbook.DefaultProductRules()
	}
	var r playbook.ProductRules
	if ok, _ := s.Store.GetSetting(sopSettingKey, &r); ok && r.Version > 0 {
		return r
	}
	return playbook.DefaultProductRules()
}

// sopPrefix is prepended to every generative system prompt.
func (s *Service) sopPrefix() string {
	if s.Store == nil {
		return ""
	}
	return s.GlobalSOP().SOPText() + "\n"
}

type sopCtxKey struct{}

// WithSOP binds a per-product rule override to a context; generative calls on
// that context use it instead of the global SOP.
func WithSOP(ctx context.Context, rules *playbook.ProductRules) context.Context {
	if rules == nil {
		return ctx
	}
	return context.WithValue(ctx, sopCtxKey{}, rules)
}

func (s *Service) sopPrefixCtx(ctx context.Context) string {
	if r, ok := ctx.Value(sopCtxKey{}).(*playbook.ProductRules); ok && r != nil && r.Version > 0 {
		return r.SOPText() + "\n"
	}
	return s.sopPrefix()
}

// SOPTextFor renders rules for a specific product when bound, else global SOP.
func (s *Service) SOPTextFor(rules *playbook.ProductRules) string {
	if rules != nil && rules.Version > 0 {
		return rules.SOPText() + "\n"
	}
	return s.sopPrefix()
}