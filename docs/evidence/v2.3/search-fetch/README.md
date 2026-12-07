# V23-4 DeepSeek Search 与 Fetch：验收证据

- 依据：Issue #76；`docs/DEV_SPEC_v2.3.md` §5；ADR-0012/0015。
- **官方字段核验（2026-12-07）**：
  - Search：https://api-docs.deepseek.com/api/search/ 、/guides/search/ 、/zh-cn/guides/search/
  - Fetch：https://api-docs.deepseek.com/api/fetch/ 、/guides/search/ 、/zh-cn/guides/search/
  - 结论已写回 `docs/DEV_SPEC_v2.3.md` §5，并固化在 `official-fields.json`。

## 核验要点（与实现一致）

- **Search** `POST /v1/tools/search`（JSON）：`query`（1–128 Unicode）、`count`（1–50，默认 10）、`ori_question`、`localization`、`need_content`（默认 false）。响应 `results[]`（title/url/snippet/summary/content/site_name/site_icon/date/authority/rerank_score）；无匹配空数组。错误 400/401/402/408/413/429/500/504。**每 1000 次成功请求 5 元，空结果不计费**；QPS 100。
- **Fetch** `POST /v1/tools/fetch`（JSON）：`url`（1–8192 字符，HTTP/HTTPS 带 host，不得含用户名/密码）。响应 `{title,content}`。错误含 403（安全策略）/404（不可提取）。**每 1000 次成功请求 5 元**；QPS 25（另有按域）。

## 实现

- `packages/deepseek-tools/src/search.ts`：`searchWeb`（query/count/ori_question/localization 透传、need_content 正文按 50k 字符截断、结果过滤、成功计费、空结果退回、失败退回）。
- `packages/deepseek-tools/src/fetch.ts`：`fetchPage`（标题+正文，超长截断）、`assertPublicHttpsUrl`（仅 https、无用户名/密码、≤8192）、`isPrivateAddress`（IPv4 私有/回环/链路本地/CGNAT/组播 + IPv6 回环/ULA/映射，**DNS 解析后 IP 检查**）；预算预留/结算/退回。
- `packages/radar/src/deepseek-search-adapter.ts`：可选雷达源（`commercial_api`），**默认关闭**；只产生元数据+链接；无 key（`MD_DS_TOOLS_DISABLED`）归一 `no_key` → 降级用户导入。
- CLI：`mdesk tools search --query [--count] [--need-content]`；`mdesk tools fetch --url [--max-chars]`；未启用/无 key → `MD_DS_TOOLS_DISABLED`。

## 证据

- `official-fields.json`：核验字段/限制/计费/QPS/来源，及 SSRF 判定与 URL 拒绝样例（http/localhost/127/10/169.254/::1/用户名密码均拒绝）。

## 测试

- `deepseek-tools/test/search.test.ts`（3）：query/count 校验、成功计费、空结果不计费（退回）、need_content 透传、预算超限、失败退回。
- `deepseek-tools/test/fetch.test.ts`（5）：SSRF IP 分类（127/10/172.16/192.168/169.254/100.64/::1/fe80/fc/映射）、仅 https、DNS 解析内网拒绝、用户名/密码、长度、denyPrivateHosts 关闭、成功计费、超长截断、空正文不计费、预算超限、内网 URL 在请求前拒绝。
- `radar/test/deepseek-search-adapter.test.ts`（4）：默认禁用零请求、元数据过滤/截断、无 key 降级、空关键词不发请求。
- `cli/test/tools-search-fetch.test.ts`（3）+ `tools-search-fetch-handler.test.ts`（2）：未启用禁用、无 key 禁用、SSRF/http/count 拒绝、缺 providers。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：950 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.93% / branches 75.73%
- 未运行 `e2e:desktop`（避免弹窗）。

## 已知限制

- 真实调用需用户 `DEEPSEEK_API_KEY`，本机无凭据，未执行真实 Search/Fetch（全离线 mock）。
- 官方 Fetch 仅返回 Markdown 正文，无法保证登录/付费墙页面；MediaDesk 不携带 Cookie、不绕过访问控制。重定向由 DeepSeek Fetch 服务端处理（官方无重定向上限参数）；本地只向固定 API 端点发一次请求，不直接跟随目标站点跳转。
- 雷达适配器为可选源，需在 `config/radar_sources.json` 显式登记（`commercial_api`）并注入已包装的 `search`（含预算）；默认关闭。
