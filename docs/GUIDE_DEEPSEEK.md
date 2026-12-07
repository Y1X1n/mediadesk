# DeepSeek 工具 API 接入指南

- 适用范围：v2.3（`providers` schema v3）
- 规范：`docs/DEV_SPEC_v2.3.md`；决策：`docs/adr/ADR-0015-deepseek-tool-apis.md`
- 边界：**LLM 不锁 DeepSeek**；DeepSeek 只承担 ASR/TTS/OCR/Search/Fetch 工具；无图像生成 API。

## 1. 配置

`<root>/config/providers.json`（示例见 `config/providers.example.json`）：

```json
{
  "schema_version": 3,
  "deepseek_tools": {
    "enabled": true,
    "base_url": "https://api.deepseek.com",
    "api_key_env": "DEEPSEEK_API_KEY",
    "asr": { "enabled": true, "slice_seconds": 115, "overlap_ms": 1000, "max_upload_mb": 8, "max_seconds": 120 },
    "tts": { "enabled": false },
    "ocr": { "enabled": false },
    "search": { "enabled": false },
    "fetch": { "enabled": false, "allowed_schemes": ["https"], "deny_private_hosts": true }
  },
  "budget_guard": {
    "daily_asr_minutes": 120,
    "daily_tts_chars": 20000,
    "daily_ocr_pages": 200,
    "daily_search_calls": 200,
    "daily_fetch_calls": 200
  }
}
```

- 密钥只从环境变量 `DEEPSEEK_API_KEY` 或 safeStorage 读取；**不写进 JSON**。
- `enabled:false` 时所有工具禁用，不发起请求。

## 2. ASR（语音转写）

### 限制（硬性）

| 项 | 限制 |
| :--- | :--- |
| 格式 | 仅 16-bit PCM WAV 或 Ogg Opus |
| WAV 采样率 | 8000/16000/22050/24000/32000/44100/48000 |
| 声道 | 单/双声道（**只识别左声道**） |
| 文件 | ≤8 MiB |
| 上传 | ≤10 分钟 |
| 音频时长 | ≤120 秒 |
| 语言 | **无语言参数，自动识别** |
| 返回 | `{request_id, text, duration_ms}`，**无时间戳/分段** |
| 并发 | 每账号 50 |

### 计费

0.78 元/小时（5 折 0.39）。按 `daily_asr_minutes` 预算；失败不计费。

### 请求示例

```bash
# 1) 规整音频：16k / 单声道 / 16-bit PCM
ffmpeg -y -i input.mp4 -vn -ac 1 -ar 16000 -c:a pcm_s16le -f wav part.wav

# 2) 上传（multipart，字段名 file；不带 language/model）
curl -sS https://api.deepseek.com/v1/tools/asr \
  -H "Authorization: Bearer $DEEPSEEK_API_KEY" \
  -F "file=@part.wav"
```

响应：

```json
{ "request_id": "…", "text": "……", "duration_ms": 43210 }
```

### 切片策略

- 115 秒/片、1 秒重叠；`115s` 先于 `8MiB` 生效（16k×2B×115s ≈ 3.68MiB）。
- 逐片转写 → 相邻片最长公共前后缀去重（2–30 字符）→ 拼接。
- 并发默认 2（官方上限 50）。

### 错误与重试

| 状态 | 处理 |
| :--- | :--- |
| 400 | 不重试，检查格式/字段 |
| 408 / 504 / 503 | 退避重试 ≤2 |
| 413 | 缩短该片并重切 ≤2 |
| 429 | 读 `Retry-After` 退避 ≤2 |
| 401 / 403 | 不重试，检查 key |

### 估算时间轴（重要）

DeepSeek ASR **不返回时间戳**。MediaDesk 用「分片偏移 + 字符权重」估算：

1. 字符权重：CJK 1.0、ASCII 字母/数字 0.5、空白 0.25、标点 0.5。
2. 按权重把每片 `duration_ms` 分配给字符。
3. 按标点切句；单句 300ms–8s；片间重叠截断。
4. 写入 `asr.json`：`timing_mode:"estimated"`、`timing_source:"deepseek-asr/char-weight-v1"`、`timing_confidence:"low"`。

**下游约束：**

- `timing_mode=estimated` 时默认**禁止**基于估算边界精确切片。
- 字幕文件与 UI 必须标注「估算时间轴，请人工校对」。
- 精确时间轴只能来自剪映原生识别字幕（`timing_mode:"exact"`）。

### 隐私

上传前必须显式同意（`consent:true`）；音频只写系统临时目录并在任务结束清理；日志不含音频/正文。

## 3. TTS（语音合成）

- 端点：`POST /v1/tools/tts`；计费 3 元/万字符（5 折 1.5）。
- 请求字段以官方文档为准（v2.3-3 先核验再实现）；MediaDesk 侧：`text` ≤ `max_chars_per_request`（默认 2000）、`voice`、`format`。
- 超长按标点切分，逐段合成拼接；输出 `sheets/{id}/prep/tts/{run}/`。
- 失败不计费；预算 `daily_tts_chars`；未启用时按钮禁用。

## 4. OCR（文字识别）

- 端点：`POST /v1/tools/ocr`；计费 1.5 元/千页。
- 支持图片/PDF；PDF 本地拆页并按页计费。
- 输出 `public_pool/materials/ocr/{id}.json`；不覆盖原图。
- 预算 `daily_ocr_pages`；失败不计费。
- 字段以官方文档为准（v2.3-3 核验）。

## 5. Search / Fetch

### Search

- 端点：`POST /v1/tools/search`；计费 5 元/千次**成功**。
- 仅存元数据 + 链接（标题/URL/摘要）；不存全文。
- 作为雷达/拆解辅助源，受素材白名单约束（ADR-0012）。

### Fetch

- 端点：`POST /v1/tools/fetch`；计费 5 元/千次**成功**。
- 仅 `https`；拒绝内网/回环/保留地址（`deny_private_hosts`）；不携带 Cookie。
- 不绕过登录/付费墙/验证码/反爬；只取公开可访问内容。
- 只存元数据；日志脱敏查询串。

## 6. 预算与账本

- 账本：`~/.mediadesk/budget/tools-YYYY-MM-DD.json`（本地日期）。
- 预留 → 结算/退回；失败全额退回；超时 15 分钟回收。
- 超限返回 `MD_DS_TOOLS_BUDGET`，提示剩余额度与重置时间，不静默降级。
- 旧 `asr-YYYY-MM-DD.json` 只读并入。

## 7. 图像能力

- DeepSeek **无图像生成 API**。
- 可选 OpenAI 兼容图像通道，默认关闭。
- 无图像配置时使用本地 SVG 模板：2.35:1（2350×1000）、3:4（1080×1440）、16:9（1920×1080）；离线、系统字体、可复现。

## 8. 快速自检

```bash
# 通用环境与配置（doctor 只查 Node/ffmpeg/账号/路径等通用项，不检查 deepseek_tools 配置或 key 状态）
node packages/cli/dist/main.js doctor --root ./sandbox --json

# DeepSeek 工具配置需人工核对 config/providers.json（deepseek_tools.enabled / task_routing）
# 与环境变量中的 key（不打印值）：
test -n "$DEEPSEEK_API_KEY" && echo "key present" || echo "key missing"
```

> 注意：`doctor` 不校验 `deepseek_tools` 开关或 key 是否有效；工具是否可用请以上述配置文件与
> 环境变量为准，并通过一次真实调用（如 `mdesk sheet asr`）确认。

## 9. 常见问题

| 现象 | 原因 | 处理 |
| :--- | :--- | :--- |
| `MD_DS_*` 未出现但工具不可用 | `deepseek_tools.enabled=false` | 开启并配置 key |
| 413 | 单文件 >8MiB 或 >120s | 检查切片参数；不要关闭切片 |
| 400 | 非 WAV/Opus 或采样率不在白名单 | 先 FFmpeg 规整 |
| 转写缺字 | 双声道只取左声道 | 混音为单声道后再上传 |
| 时间轴不准 | 估算模式固有误差 | 改用剪映字幕或人工校对 |
| 429 | 并发/频率超限 | 降低并发，读 `Retry-After` |
