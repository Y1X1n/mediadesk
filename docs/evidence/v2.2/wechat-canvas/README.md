# V22-WX1 公众号画布证据（Issue #46）

- 日期：2026-12-06
- 环境：Windows 本机；离线（不调用微信 API、不抓取外链图片）。
- 依赖：`#17/#18` 去 AI 味接口、`#26` 封面/渲染基础（本包自研 SVG 封面，无需 FFmpeg）。

## 能力

- 导入 `.md/.markdown/.txt`：标题/段落/引用/列表/代码块/内联图片；图片保序，外链图片仅标记 `external=true`（需转存），不下载。
- 排版：**5 套自研主题** `minimal/magazine/warm/tech/editorial`；全部内联样式、系统安全字体，无 `<script>`、无外链字体/样式表。
- 6 组标题候选（≤32 字，curiosity/result/conflict/howto/question/list）。
- 2.35:1 封面：940×400 SVG 模板；`cropPercentFor2_35` 给出微信 `cover_info` 兼容的居中裁剪百分比。
- 字段预检：标题 ≤32、作者 ≤16、摘要 ≤120、正文 <20,000 字符且 <1MB；图片 jpg/png 且 ≤1MB。
- 导出：`article.html`、`cover.svg`、`images.json`、`README.md`（人工发布步骤）、`wechat_export.zip`（STORE 模式，确定性字节）。
- 人味改写：引擎改写后复用 `numbersGrounded`（#44）复检数字，改动即 `MD_WECHAT_ENGINE_FAILED`。

## 实测（本目录产物，由 `mdesk wechat canvas` 生成）

| 文件 | 说明 |
| :--- | :--- |
| `wechat_article.json` | 契约：`article_id`、6 组标题、图片清单、主题、状态 `draft` |
| `article.html` | magazine 主题渲染：`<section style>`/`<h1 style>` 内联、无 script |
| `cover.svg` / `cover-preview.svg` | 940×400（2.35:1）封面模板 |
| `images.json` | 图片清单（name/path/mime/bytes/external） |
| `README.md` | 人工发布步骤（未认证/无固定 IP 时复制粘贴） |
| `wechat_export.zip` | 打包上述产物（`PK\x03\x04` 头、EOCD 尾） |

- 封面尺寸：940×400，比例 2.35；`cropPercentFor2_35(2000,400)` 左右各 26.5%，`(400,2000)` 上下各 45.74%。

## 测试

- `pnpm --filter @mediadesk/wechat test`：11 passed。
  - 导入保序/图片校验（gif、>1MB、缺体积、外链标记）；
  - 5 主题 HTML 结构/内联/无 script/无外链、文本转义；
  - 6 标题风格齐全且 ≤32；封面 2.35:1/裁剪百分比；
  - 字段超限拒绝（标题/作者/摘要/正文）；
  - 人味改写数字守卫；导出 HTML/封面/清单/README/ZIP；ZIP 确定性。
- CLI `mdesk wechat canvas --account --input --theme --export`：JSON 单行 envelope，产物落 `wechat/` 与 `wechat_export/`。
