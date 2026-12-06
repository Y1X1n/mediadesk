# 本地 ASR（S3-2）证据

日期：2026-12-06；平台：Windows x64（Git Bash）；Python：3.13.17。

## 协议与实现

- Python sidecar：`packages/asr/python/sidecar.py`
  - stdin 首行单行 JSON：`audio_path/model/device/compute_type/language`，另含 `model_dir/vad_filter/local_files_only/cancel_file`。
  - stdout：JSONL `segment` / `done` / `error`；stderr 仅日志。
  - 转写期间 stdin 收到 `cancel` 行即终止（同时兼容 SIGINT/SIGTERM/取消文件）。
  - `--health` 输出单行 JSON 并检查 `faster_whisper` / `ctranslate2`。
- TypeScript：`packages/asr/src/local/`
  - `LocalWhisperAdapter` 实现 `AsrAdapter`；venv 默认 `~/.mediadesk/asr-venv`；模型缓存 `~/.mediadesk/models/faster-whisper/{model}`。
  - 安装器固定 `faster-whisper==1.2.1` + `ctranslate2==4.9.2`；默认只打印可复制命令，`execute=true` 才执行 venv + pip。
  - 子进程超时/取消/崩溃映射稳定错误码；等待 close 并升级 SIGKILL，避免僵尸进程。

## 本机真实安装

默认 PyPI 尝试：

```bash
/tmp/mdesk-venv-test/Scripts/python.exe -m pip install --disable-pip-version-check "faster-whisper==1.2.1" "ctranslate2==4.9.2"
```

结果：`ctranslate2` 23.1 MB 下载耗时 10:33（21.8 kB/s），随后 `onnxruntime` 16.7 MB 长时间无进展，约 12 分钟后终止；未完成。原始记录见 `pip-install-default.txt`。

改用清华镜像重试并成功：

```bash
/tmp/mdesk-venv-test/Scripts/python.exe -m pip install --disable-pip-version-check --timeout 30 --retries 2 \
  -i https://pypi.tuna.tsinghua.edu.cn/simple "faster-whisper==1.2.1" "ctranslate2==4.9.2"
```

结果：`Successfully installed ... ctranslate2-4.9.2 faster-whisper-1.2.1 ...`；完整记录见 `pip-install-mirror.txt`。
真实版本校验：`faster-whisper 1.2.1`、`ctranslate2 4.9.2`。

## 健康检查

- 系统 Python（未装 wheel）：`health-system-python.txt`，`ok=false`、`ModuleNotFoundError: ctranslate2`，退出 1。
- venv Python：`health-venv.json`，`ok=true`，版本 1.2.1 / 4.9.2，退出 0（`health-venv.exit.txt`）。
- 经 `LocalWhisperAdapter.health()` 调用真实 venv：`adapter-health.json`，`ok=true`。
- 系统 Python 执行 sidecar 转写请求（未装 wheel）：`protocol-install-error.txt`，返回 `MD_ASR_LOCAL_INSTALL`，退出 1。

## 模型与转写说明

本证据未下载/提交任何模型或音频；因此未执行真实模型转写。CI 使用 Node mock sidecar 验证协议：segment/done 解析、cancel 行、崩溃、超时、安装/模型失败映射，见 `packages/asr/test/local-sidecar.test.ts`。

若目标机器 Python 3.13 无可用 wheel 或网络不可达，建议改用 whisper.cpp 本地 sidecar 或云端 ASR；云端失败可通过 `shouldFallbackToLocal` 信号切换到本地。

## 检查结果

- `pnpm --filter @mediadesk/asr test`：6 个测试文件、65 个测试通过。
- `pnpm build`：通过。
- `pnpm typecheck`：通过。
- `pnpm lint`：通过。
- `pnpm test`：通过（全仓）。
- `pnpm test:coverage`：通过（CI ubuntu-latest / windows-latest 双绿）。全局 lines 83.3–83.33%、branches 75.46–75.54%、functions 76.58–76.65%（阈值 80/75）；`packages/asr/src/local/sidecar.ts` lines 100%、branches 93.44–95.08%、functions 91.89%。`path-guard.ts` / `transitions.ts` 仍为 lines 100%、branches 100%。（`core/src/fs/lock.ts` 含计时相关用例，两次平台跑分有约 0.08% 浮动。）
