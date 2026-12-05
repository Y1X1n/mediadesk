# ADR-0013：微信公众号画布、素材转存与草稿/发布

- 状态：Accepted
- 日期：2026-12-05
- 相关：`docs/PRD_v2.2.md` §4.5；`docs/DEV_SPEC_v2.2.md` §6

## 背景

公众号画布需要：md/txt+图片导入、AI 人味改写、多套排版、6 组标题、2.35:1 封面、图片转存微信素材库、直推草稿箱/发布/回读。

微信官方接口有硬限制：

- `draft_add`：`POST /cgi-bin/draft/add`；title ≤32 字、author ≤16 字、digest ≤120 字、content <20,000 字符且 <1MB；正文图片必须经 `media/uploadimg` 上传（jpg/png ≤1MB）；封面必须永久 `thumb_media_id`；裁剪支持 `2.35_1`/`1_1`。
- `freepublish_submit`：`POST /cgi-bin/freepublish/submit`，body `media_id`；仅**认证**公众号/服务号；2025-07 起个人/未认证企业回收权限；提交成功≠发布成功，需 callback/回读。
- IP 白名单：服务端接口需固定出口 IP；不在白名单返回 `40164`；配置 10–30 秒/10 分钟生效。
- 错误：40164/40125/40013/45009/53503/53504/53505。

## 决策

1. `packages/wechat`：本地 Markdown AST → 微信兼容 HTML（内联样式、无 script、外链图片先转存）；≥5 套自研排版主题；6 组标题；2.35:1 封面；不复制目标站点模板/文案。
2. 图片：逐张 `media/uploadimg`，校验 jpg/png ≤1MB；失败保留映射，重试；正文 <20k/<1MB 预检。
3. 封面：上传永久素材得 `thumb_media_id`；`cover_info.crop_percent_list.ratio=2.35_1`（可选 1_1）。
4. 草稿：`draft_add`；保存 `draft_media_id`；不直接从前端调用。
5. 发布：`freepublish_submit` 仅认证主体；提交后轮询 `freepublish/get`/callback `PUBLISHJOBFINISH`；状态 0/1/2/3/4/5/6 映射；回读 URL。
6. 未认证/无固定 IP：只生成 HTML/图片 zip，人工粘贴/发布；UI 明示"仅草稿/手工"。
7. 凭据：AppID 非密，AppSecret 存 safeStorage 密文；IP 白名单由用户在微信后台配置；**不内置代理/不代管出口 IP**；动态 IP 用户可自行使用静态出口。
8. 禁止网页自动化公众号后台操作；只走官方 API 或人工。

## 后果

- 正面：官方链路、可回读、错误可诊断；未认证仍有本地排版价值。
- 负面：认证/固定 IP 门槛；桌面动态 IP 可能 40164；图片/正文限制严格；发布异步需轮询/回调。
- 风险：平台规则变化（权限回收、接口限额）需版本化适配。

## 备选方案

| 方案 | 结论 | 原因 |
| :--- | :--- | :--- |
| 浏览器自动化后台 | 拒绝 | 违反红线、易失效 |
| 只生成 HTML | 不采纳 | 官方 API 可用，草稿/回读有价值 |
| 不做 IP 白名单提示 | 拒绝 | 40164 高发 |
| 明文存 AppSecret | 拒绝 | 泄露风险 |

## 证据

- [draft_add](https://developers.weixin.qq.com/doc/subscription/api/draftbox/draftmanage/api_draft_add.html)
- [freepublish_submit](https://developers.weixin.qq.com/doc/subscription/api/public/api_freepublish_submit.html)
- [uploadimg](https://developers.weixin.qq.com/doc/subscription/api/notify/message/api_uploadimage.html)
- [IP 白名单](https://developers.weixin.qq.com/doc/oplatform/developers/basic_func/ip_whitelist.html)