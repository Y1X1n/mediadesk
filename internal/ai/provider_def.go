package ai

// ProviderDef is the declarative builtin provider definition: identity,
// endpoint, wire protocol and credential kind only. Request shaping lives in
// the protocol clients (providers.go / codex.go) and model catalogs are
// derived from these defs by the registry (provider_registry.go).
// Adding a builtin provider = adding one entry here, nothing else.
type ProviderDef struct {
	ID             string
	DisplayName    string
	AuthType       string // "api-key" | "oauth" | "optional" | "none"
	DefaultBaseURL string
	Protocol       string // openai-completions | anthropic-messages | google-generate | codex-responses
	OAuthFlow      string // flow key for oauth.go dispatch; "" when unsupported
	Models         []ModelDef
	Capabilities   Capabilities
	// Headers are declared extra request headers (builtins: none; file defs
	// may declare; sanitized at merge time).
	Headers map[string]string
}

// Capabilities declares non-chat abilities of a provider. A nil
// ImageGeneration means the provider does not serve generated images.
type Capabilities struct {
	ImageGeneration *ImageCapability
}

// ImageCapability is the declared image-generation surface: the default
// model plus the full model list image resolution may pick from.
type ImageCapability struct {
	DefaultModelID string
	Models         []ModelDef
}

// ModelDef is one declared model. Kind is "chat" (default) or "image".
type ModelDef struct {
	ID          string
	DisplayName string
	Kind        string
}

func chatModel(id string) ModelDef { return ModelDef{ID: id} }

var builtinProviderDefs = []ProviderDef{
	{
		ID: "deepseek", DisplayName: "DeepSeek", AuthType: "api-key",
		DefaultBaseURL: "https://api.deepseek.com", Protocol: "openai-completions",
		Models: []ModelDef{chatModel("deepseek-chat"), chatModel("deepseek-reasoner")},
	},
	{
		ID: "openai", DisplayName: "OpenAI", AuthType: "api-key",
		DefaultBaseURL: "https://api.openai.com/v1", Protocol: "openai-completions",
		Models: []ModelDef{chatModel("gpt-4o-mini"), chatModel("gpt-4o")},
		Capabilities: Capabilities{
			ImageGeneration: &ImageCapability{
				DefaultModelID: "gpt-image-1",
				Models: []ModelDef{
					{ID: "gpt-image-1", Kind: "image"},
					{ID: "gpt-image-1-mini", Kind: "image"},
					{ID: "dall-e-3", Kind: "image"},
				},
			},
		},
	},
	{
		ID: "anthropic", DisplayName: "Anthropic", AuthType: "optional",
		DefaultBaseURL: "https://api.anthropic.com/v1", Protocol: "anthropic-messages",
		OAuthFlow: "anthropic",
		Models:    []ModelDef{chatModel("claude-sonnet-4-5")},
	},
	{
		ID: "openai-codex", DisplayName: "OpenAI Codex (ChatGPT 订阅)", AuthType: "oauth",
		DefaultBaseURL: "https://chatgpt.com/backend-api/codex", Protocol: "codex-responses",
		OAuthFlow: "codex",
		Models:    []ModelDef{chatModel("gpt-6.2-astra"), chatModel("gpt-6.2-sol"), chatModel("gpt-6-sol"), chatModel("gpt-5.6-sol")},
	},
	{
		ID: "google", DisplayName: "Google Gemini", AuthType: "api-key",
		DefaultBaseURL: "https://generativelanguage.googleapis.com/v1beta", Protocol: "google-generate",
		Models: []ModelDef{chatModel("gemini-2.0-flash")},
	},
	{
		ID: "openrouter", DisplayName: "OpenRouter", AuthType: "api-key",
		DefaultBaseURL: "https://openrouter.ai/api/v1", Protocol: "openai-completions",
	},
	{
		ID: "dashscope", DisplayName: "通义千问 (DashScope)", AuthType: "api-key",
		DefaultBaseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1", Protocol: "openai-completions",
		Models: []ModelDef{chatModel("qwen-plus"), chatModel("qwen-turbo"), chatModel("qwen-max")},
	},
	{
		ID: "zhipu", DisplayName: "智谱 GLM", AuthType: "api-key",
		DefaultBaseURL: "https://open.bigmodel.cn/api/paas/v4", Protocol: "openai-completions",
		Models: []ModelDef{chatModel("glm-4-flash"), chatModel("glm-4-plus")},
	},
	{
		ID: "moonshot", DisplayName: "Kimi (Moonshot)", AuthType: "api-key",
		DefaultBaseURL: "https://api.moonshot.cn/v1", Protocol: "openai-completions",
		Models: []ModelDef{chatModel("moonshot-v1-8k"), chatModel("moonshot-v1-32k")},
	},
	{
		ID: "siliconflow", DisplayName: "SiliconFlow", AuthType: "api-key",
		DefaultBaseURL: "https://api.siliconflow.cn/v1", Protocol: "openai-completions",
	},
	{
		ID: "groq", DisplayName: "Groq", AuthType: "api-key",
		DefaultBaseURL: "https://api.groq.com/openai/v1", Protocol: "openai-completions",
		Models: []ModelDef{chatModel("llama-3.3-70b-versatile"), chatModel("llama-3.1-8b-instant")},
	},
	{
		ID: "mistral", DisplayName: "Mistral", AuthType: "api-key",
		DefaultBaseURL: "https://api.mistral.ai/v1", Protocol: "openai-completions",
		Models: []ModelDef{chatModel("mistral-large-latest"), chatModel("mistral-small-latest")},
	},
	{
		ID: "together", DisplayName: "Together AI", AuthType: "api-key",
		DefaultBaseURL: "https://api.together.xyz/v1", Protocol: "openai-completions",
	},
	{
		ID: "fireworks", DisplayName: "Fireworks AI", AuthType: "api-key",
		DefaultBaseURL: "https://api.fireworks.ai/inference/v1", Protocol: "openai-completions",
	},
	{
		ID: "minimax", DisplayName: "MiniMax", AuthType: "api-key",
		DefaultBaseURL: "https://api.minimax.chat/v1", Protocol: "openai-completions",
		Models: []ModelDef{chatModel("abab6.5s-chat")},
	},
	{
		ID: "ollama", DisplayName: "Ollama (本地)", AuthType: "none",
		DefaultBaseURL: "http://localhost:11434/v1", Protocol: "openai-completions",
	},
}

// BuiltinProviderDef looks up a builtin definition by id.
func BuiltinProviderDef(id string) (ProviderDef, bool) {
	return builtinDefByID(id)
}

func builtinDefByID(id string) (ProviderDef, bool) {
	for _, d := range builtinProviderDefs {
		if d.ID == id {
			return d, true
		}
	}
	return ProviderDef{}, false
}

// SupportsOAuth reports whether this provider offers a subscription login
// flow (in addition to, or instead of, an API key).
func (d ProviderDef) SupportsOAuth() bool {
	return d.OAuthFlow != "" && (d.AuthType == "oauth" || d.AuthType == "optional")
}

// entry renders the effective runtime config for this definition. Image-kind
// models are excluded from the chat model list; image resolution reads the
// def directly (P2).
func (d ProviderDef) entry() ProviderConfig {
	models := []string{}
	for _, m := range d.Models {
		if m.Kind == "image" {
			continue
		}
		models = append(models, m.ID)
	}
	entry := ProviderConfig{
		NoKeyAllowed: d.AuthType == "none",
		Headers:      sanitizeProviderHeaders(d.Headers),
		Source:       "builtin",
		ID:           d.ID,
		Name:         d.DisplayName,
		BaseURL:      d.DefaultBaseURL,
		// Protocol is the wire protocol name (see ProviderConfig).
		Protocol: d.Protocol,
		Models:   models,
	}
	if cap := d.Capabilities.ImageGeneration; cap != nil {
		for _, m := range cap.Models {
			entry.ImageModels = append(entry.ImageModels, m.ID)
		}
		entry.ImageDefaultModel = cap.DefaultModelID
		if entry.ImageDefaultModel == "" && len(entry.ImageModels) > 0 {
			entry.ImageDefaultModel = entry.ImageModels[0]
		}
	}
	return entry
}
