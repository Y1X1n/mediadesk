# 真实链路验收（DeepSeek 官方 API）

- 日期：2026-12-07
- 基线：`main` @ `c647a5c`
- 环境：Windows 10.0.26300 / Node v24.11.1 / pnpm 12.26.0
- 凭据：`DEEPSEEK_API_KEY`（仅环境变量，未入库）

## 1. DeepSeek 全家桶实测（真实调用）

| 能力 | 端点 | 结果 |
|---|---|---|
| 文本 LLM | `POST /chat/completions`（`deepseek-flash`） | 成功，usage 返回正常 |
| ASR | `POST /v1/tools/asr` | 成功；正弦波返回空文本，TTS 中文音频回读 100% 准确 |
| TTS | `POST /v1/tools/tts`（`text` + `voice_id=stella`） | 成功，输出 195KB WAV |
| OCR | `POST /v1/tools/ocr`（multipart `file` + `purpose`） | 成功，返回 `page_count`/`pages[].text` |
| Search | `POST /v1/tools/search` | 成功，返回真实结果（标题/URL/摘要） |
| Fetch | `POST /v1/tools/fetch` | 成功，返回网页正文 |

### ASR 实测样本

TTS 输入：`今天店里来了三十位客人，三小时卖完了全部菜品，老客带新客排队到门口。`
ASR 回读：`今天店里来了30位客人，三小时卖完了全部菜品。老客带新客排队到门口。`（`duration_ms=6920`）

> 注：数字「三十」被归一为「30」属 ASR 正常行为，语义一致。

## 2. 端到端链路（真实模型，非 fixture）

```
mdesk account init --id acc_e2e --mode 1
mdesk sheet new --account acc_e2e --idea "昨天店里突然停电..."
mdesk sheet script --account acc_e2e --sheet <id>   # 3 版并发生成，16.3 秒
mdesk sheet select --sheet <id> --variant v1          # 推进 2_scripted
```

结果：`requested=3, generated=3, failures=[]`；三版切入角（冲突/故事/数据）差异明显，口语化，无 AI 腔。

## 3. 已修复的真实缺陷

| 缺陷 | 现象 | 修复 |
|---|---|---|
| CLI 无真实 LLM | `sheet script` 直接抛「适配器尚未接入」 | PR #95 实现 `LlmClient` + `LlmScriptEngine` |
| Hook 重复 | `script_final.md` 中 Hook 出现两遍 | PR #100 提示词约束 + 引擎去重兜底 |
| 切片计划重叠时长 | 第 2 片 116000ms 超 115s 上限 | PR #103 修正 |
| 短文本逐字切分 | 6 字/180s 被切成单字 | PR #103 修正 |

## 4. 质量门禁

- `pnpm build && pnpm lint && pnpm test` 全绿
- `pnpm test:coverage` 通过（lines ≥80%、branches ≥75%）
- CI ubuntu-latest + windows-latest 双绿

## 5. 未完成 / 需要用户提供

- 公众号/YouTube/X/抖音/B站真机发布：需 AppID/Secret/开发者账号/企业资质
- 支付/订阅/License：未实现
- F04–F07 编导流程、数据中心、发布适配器：未开始
