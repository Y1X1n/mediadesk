# PRD-PROVIDER：供应商结构改造方案

> 学 HanaAgent（liliMozi/openhanako，Apache-2.0）的组织方法，自有 Go 代码重写（遵循 AGENTS clean-room 铁律：只学结构与接口事实，不抄代码）。状态：**P0–P3 全部已实施**（2026-12-11，提交记录见 WORK.md 里程碑 31）。

## 1. 现状实测（2026-12-11，internal/ai/providers.go）

- 内置供应商写死在 `builtinProviders` 数组：deepseek / openai / anthropic / openai-codex / google / openrouter 共 6 家，`ProviderConfig{ID, Name, BaseURL, APIType, Models}`，APIType 只有 `openai | anthropic | google | codex` 四种。
- 自定义供应商存 DB 设置 `models.custom_providers`（id/name/baseUrl/modelIds），APIType 一律强制 `openai`；用户无法改内置端点、无法隐藏内置供应商。
- 凭据：`secrets.json`（0600），条目分 `api_key` / `oauth`；`providerCredential()` 统一解析并对 oauth 做临期刷新。**这部分已经是干净的，不动。**
- 模型槽位：`models.default = {chat, utility, image: {provider, id}}`，Resolve 按槽位选、无凭据自动回退第一家有钥匙的供应商。
- OAuth 支持判断硬编码两处：`settings.go` catalog 的 `p.ID == "anthropic" || p.ID == "openai-codex"`；`oauth.go` 三处 switch 按 ID 分发流程。
- 生图：`ResolveImageModel()` 里硬编码 `gpt-image-1`、非 openai 供应商直接拿 `Models[0]` 当生图模型，口径脆弱。
- 请求形状：`Complete()` 按 APIType switch 到四个 client（openai/anthropic/google/codex）；目前**不存在**任何供应商特有的 payload 补丁（如 DeepSeek reasoning 字段处理），所有差异都藏在协议 client 里。

## 2. 借鉴的四层结构（HanaAgent 做法提炼）

1. **薄定义**：每家供应商一个声明文件，只写 id/显示名/鉴权类型/默认端点/协议名，模型列表与请求逻辑不在里面；带媒体能力的才额外声明 capabilities。
2. **注册表合并**：内置定义 + 用户自定义 + 用户覆盖层三源合并成生效条目（用户覆盖 > 定义默认），支持删除内置；持久化与定义分离。
3. **能力面**：chat 与各媒体能力分开声明凭据来源，同一供应商不同能力可走不同凭据通道（credentialLanes）。
4. **兼容层契约**：所有供应商特有的出站 payload 补丁收口到一个 dispatcher，子模块实现 `matches(model)` + `apply(payload, model, options)`（不可变），文件头强制写明「处理对象 / 协议问题 / 删除条件」，禁止在调用点内联分支。

## 3. 目标结构（Go 版，单包多文件，不新建子包）

保持 `internal/ai` 单包（同 api 包先例，不引入循环依赖），文件分工：

| 文件 | 职责 |
|---|---|
| `provider_def.go` | `ProviderDef` 类型 + 6 家内置薄定义（拆自现 `builtinProviders`） |
| `provider_registry.go` | 合并逻辑：内置 + `models.custom_providers` + 新增覆盖层 `models.provider_overrides`，产出生效条目 `ProviderEntry`；`providerByID`/`allProviders`/`CredentialStatus` 迁入 |
| `providers.go` | 瘦身后只留协议 client（completeOpenAI/Anthropic/Google/Codex）与消息渲染 |
| `provider_compat.go` | dispatcher `normalizePayload(payload, model, mode)` + 通用模块 |
| `provider_compat_deepseek.go` | DeepSeek 模块（P1 才建，见分期） |

关键类型（自有设计）：

```go
type ProviderDef struct {
    ID            string
    DisplayName   string
    AuthType      string // "api-key" | "oauth" | "optional" | "none"（该供应商接受的凭据类型）
    DefaultBaseURL string
    Protocol      string // openai-completions | anthropic-messages | google-generate | codex-responses
    AuthKey       string // secrets 条目 key，与 ID 不同时才填（当前 6 家都不需要）
    Models        []ModelDef
    Capabilities  Capabilities // Chat 凭据来源；ImageGeneration（默认模型 + 模型表），见下
}

type ModelDef struct {
    ID       string
    DisplayName string
    Aliases  []string
    Kind     string // chat | image（缺省 chat）
}
```

字段映射：现 `APIType: "openai"` → `Protocol: "openai-completions"`，`"anthropic"` → `"anthropic-messages"`，`"google"` → `"google-generate"`，`"codex"` → `"codex-responses"`（纯改名，client switch 跟着改，前端 DTO 不变）。

**能力面最小版**：`Capabilities.ImageGeneration{DefaultModelID, Models[]}` 只给 openai 填（gpt-image-1 系），其余供应商不填即表示不支持生图——`ResolveImageModel` 改为按此查表，消灭 `gpt-image-1`/`Models[0]` 硬编码。credentialLanes 概念先不做（当前没有一家需要双通道），等真出现「同供应商聊天用 A 钥匙、生图用 B 钥匙」时再加。

**OAuth 去硬编码**：`supportsOAuth` 改为从 def 的 `AuthType` 推导（agent 实现承诺：anthropic 与 openai-codex 两个流程实现保持不变，只是分发从 switch ID 改为按 def 注册的 flow key 查表）。catalog 输出字段不变。

**用户覆盖层**（新增 additive 设置 `models.provider_overrides`）：
- `{"<id>": {"baseUrl": "…", "hidden": true}}`——内置供应商可改端点、可隐藏；
- 自定义供应商的存储键与形状完全不动（`models.custom_providers`）。

**兼容层契约**（P1）：

```go
type CompatModule interface {
    Matches(modelID string) bool        // 必须容忍空字符串
    Apply(payload map[string]any, modelID string, mode string) map[string]any // 不可 mutate 输入
}
```

每个模块文件头注释三要素：处理对象 / 协议问题（链接官方文档）/ 删除条件。首批模块只建真需要的：通用模块（剥空 tools 数组——现在无工具时不发 tools 字段已等价，去留见 P1 评估）、DeepSeek 模块（reasoner 模型的 `reasoning_effort` 映射与思考模式 max_tokens 下限——接 reasoning 参数时才建）。**不预建空框架**：dispatcher 随第一个真模块一起落地。

## 4. 数据兼容承诺

- `secrets.json` 结构与路径不动（api_key/oauth 条目、0600）；`models.default` 三槽位形状不动；`models.custom_providers` 不动。
- 新增的只有 `models.provider_overrides` 一个 additive 设置键；无 schema 迁移。
- 前端 catalog DTO 字段不变（providers[] 仍含 id/name/kind/configured/authType/supportsOAuth/maskedKey/models/imageModels），设置页零改动（P2 隐藏/改端点才动 UI）。
- 回滚 = revert 对应提交，无数据状态需要回滚。

## 5. 分期（每期独立验收，make check 全绿才进下一期）

- **P0 结构搬迁（行为零变更）**：ProviderDef + 注册表合并替代 `builtinProviders/allProviders/providerByID`；APIType→Protocol 改名；OAuth 分发查表化。验收：catalog 快照与改造前逐字段一致（金测）；`settings.testProvider` 对 deepseek 与 openai-codex 各真实调用一次成功。
- **P1 compat dispatcher**（已实施）：dispatcher + DeepSeek reasoner 模块（utility 剥 tools + max_tokens 下限 1024）；payload 金测（matches 真值表、apply 在 chat/utility 两模式、输入不可变断言）。
- **P2 能力面与覆盖层**（已实施）：image capabilities 查表替换 `ResolveImageModel` 硬编码；provider_overrides 生效（改端点/隐藏任意供应商），catalog 统一合并输出，设置页补端点覆盖/隐藏入口。
- **P3 本地文件式供应商定义**（已实施）：`<用户数据目录>/provider-defs/*.json` 并入注册表（优先级：内置 > 文件定义 > 设置内自定义；协议白名单、禁声明 OAuth、禁影子内置、mtime 缓存）。

## 6. 非目标

- 不抄 HanaAgent 代码（Apache-2.0 也只学方法，Go 自有实现）。
- 不做联网模型发现/自动同步模型列表（Hana 有 model-sync，我们保持静态表 + 用户自定义模型列表）。
- 不做 per-model 请求头、用量台账（UsageLedger）、能力市场——与单用户桌面工作台无关。
- 不动 ASR/Search 等非模型供应商设置（`tools.asr`、`tools.deepseek` 搜索、`resolver.config` 各自保持现状）。

## 7. 成本与风险

- P0 约 1 次里程碑工作量（providers.go 704 行中约 200 行定义/合并逻辑搬迁）；风险集中在 Resolve 回退逻辑与 catalog 输出，靠金测守住。
- 最大风险不是代码而是范围蔓延：能力面、兼容层都极易过度设计，故每期只解决当时存在的真实问题（P0 解决定义/合并/硬编码，P1/P2 等真实需求出现再启动）。
