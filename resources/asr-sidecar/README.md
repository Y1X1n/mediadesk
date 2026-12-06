# ASR sidecar（占位）

本地 faster-whisper sidecar（Issue #23）尚未合入本分支；本目录仅用于打包契约占位。

- 合入后应放置 `transcribe.py` 与依赖说明（不打包 Python 运行时/模型，首启按需安装）。
- 运行期自检：缺失时 doctor/诊断会标记 `asr_sidecar: missing`，并提示安装；不影响云端 ASR。
- 本文件不是可执行脚本；不伪造 sidecar 能力。
