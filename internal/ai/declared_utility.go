package ai

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

type UtilityDestination struct {
	Name  string `json:"name"`
	Host  string `json:"host"`
	Model string `json:"model"`
	Proof string `json:"proof"`
}

type UtilitySetup struct {
	Target   *UtilityDestination
	Hint     string
	provider ProviderConfig
}

func (s *Service) UtilitySetup() UtilitySetup {
	return s.selectedSetup("utility", "chat")
}

func (s *Service) WriterSetup() UtilitySetup {
	return s.selectedSetup("chat", "utility")
}

func (s *Service) selectedSetup(preferred, alternate string) UtilitySetup {
	if s == nil {
		return UtilitySetup{Hint: "模型服务尚未启动。"}
	}
	models := s.modelsConfig()
	selection := models[preferred]
	if selection == nil {
		selection = models[alternate]
	}
	cfg, _ := selection.(map[string]any)
	id, _ := cfg["provider"].(string)
	model, _ := cfg["id"].(string)
	if strings.TrimSpace(id) == "" || strings.TrimSpace(model) == "" {
		return UtilitySetup{Hint: "请在「默认模型分配」中指定主力模型或编导分析模型。"}
	}
	p, found := s.providerByID(id)
	if !found || p.Hidden || p.NoKeyAllowed {
		return UtilitySetup{Hint: "原模型服务不可用，请在「默认模型分配」中重新选择在线模型。"}
	}
	if configured, _, _ := s.CredentialStatus(id); !configured {
		return UtilitySetup{Hint: p.Name + " 尚未授权，请在「模型服务」中完成授权。"}
	}
	endpoint, err := url.Parse(p.BaseURL)
	if err != nil || endpoint.Hostname() == "" || endpoint.User != nil || endpoint.RawQuery != "" || endpoint.ForceQuery || strings.Contains(p.BaseURL, "#") || (endpoint.Scheme != "http" && endpoint.Scheme != "https") {
		return UtilitySetup{Hint: "请在「模型服务」中检查 " + p.Name + " 的接口地址。"}
	}
	raw, _ := json.Marshal([]string{p.ID, model, p.Protocol, p.BaseURL})
	target := &UtilityDestination{Name: p.Name, Host: endpoint.Host, Model: model, Proof: fmt.Sprintf("%x", sha256.Sum256(raw))}
	return UtilitySetup{Target: target, provider: p}
}

// ConfiguredUtility does not refresh credentials or choose a fallback provider.
func (s *Service) ConfiguredUtility() (UtilityDestination, bool) {
	if dest := s.UtilitySetup().Target; dest != nil {
		return *dest, true
	}
	return UtilityDestination{}, false
}

func (s *Service) CompleteDeclaredUtility(ctx context.Context, proof, system, prompt string) (string, error) {
	return s.CompleteDeclaredUtilityLimited(ctx, proof, system, prompt, 3000)
}

func (s *Service) CompleteDeclaredUtilityLimited(ctx context.Context, proof, system, prompt string, maxTokens int) (string, error) {
	return s.completeSelected(ctx, s.UtilitySetup(), proof, system, prompt, nil, "utility", maxTokens)
}

func (s *Service) CompleteDeclaredUtilityMultimodal(ctx context.Context, proof, system, prompt string, attachments []MediaAttachment, maxTokens int) (string, error) {
	return s.completeSelected(ctx, s.UtilitySetup(), proof, system, prompt, attachments, "utility", maxTokens)
}

func (s *Service) CompleteDeclaredWriter(ctx context.Context, proof, system, prompt string) (string, error) {
	return s.completeSelected(ctx, s.WriterSetup(), proof, system, prompt, nil, "chat", 8000)
}

func (s *Service) CompleteEditorial(ctx context.Context, proof, system, prompt string) (string, error) {
	return s.completeSelected(ctx, s.WriterSetup(), proof, system, prompt, nil, "editorial", 8000)
}

func (s *Service) completeSelected(ctx context.Context, setup UtilitySetup, proof, system, prompt string, attachments []MediaAttachment, mode string, maxTokens int) (string, error) {
	p, dest := setup.provider, setup.Target
	if dest == nil || dest.Proof != proof {
		return "", errors.New("模型设置已变化，请重新核对接收方。")
	}
	key, auth, account := s.providerCredential(p.ID)
	if strings.TrimSpace(key) == "" {
		return "", errors.New("所选模型缺少可用凭据。")
	}
	resolved := ResolvedModel{Provider: p, ModelID: dest.Model, APIKey: key, AuthType: auth, AccountID: account}
	if mode == "editorial" {
		mode = "chat"
	} else {
		system = s.sopPrefixCtx(ctx) + system
	}
	msg, _, err := s.Complete(ctx, resolved, chatRequest{
		Messages:  []Message{{Role: "system", Content: system}, {Role: "user", Content: prompt, Attachments: attachments}},
		MaxTokens: maxTokens, Mode: mode, declaredEndpoint: true,
	})
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(msg.Content), nil
}

var errDeclaredEndpointRedirect = errors.New("模型接口返回了重定向，请重新核对配置的接收方。")

func (s *Service) sendCompletion(req *http.Request, declaredEndpoint bool) (*http.Response, error) {
	client := s.HTTPClient()
	if declaredEndpoint {
		client.CheckRedirect = func(*http.Request, []*http.Request) error {
			return errDeclaredEndpointRedirect
		}
	}
	resp, err := client.Do(req)
	if errors.Is(err, errDeclaredEndpointRedirect) {
		return nil, errDeclaredEndpointRedirect
	}
	return resp, err
}
