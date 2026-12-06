#!/usr/bin/env python3
"""faster-whisper sidecar（S3-2）。

协议：
- stdin：首行单行 JSON `{audio_path, model, device, compute_type, language, ...}`；
  转写期间可再写入一行 `cancel`，sidecar 在分段边界终止。
- stdout：JSONL
  - `{"type":"segment","start_ms":int,"end_ms":int,"text":str}`
  - `{"type":"done","duration_ms":int,"provider":"local-faster-whisper","model":str,"language":str}`
  - `{"type":"error","code":str,"message":str}`（安装/模型/崩溃/取消）
- stderr：日志，不写音频正文。
- `--health`：stdout 单行 JSON `{ok, python, faster_whisper, ctranslate2, model_dir}`。

不自动联网下载模型；模型目录由调用方指定并预置。
"""
from __future__ import annotations

import json
import os
import signal
import sys
import threading
from pathlib import Path
from typing import Any

CANCELLED = threading.Event()


def _handle_signal(_signum: int, _frame: Any) -> None:
    CANCELLED.set()


def _watch_stdin_cancel() -> None:
    """首行请求之后监听 `cancel` 行（stdin 保持打开）。"""
    while not CANCELLED.is_set():
        line = sys.stdin.readline()
        if line == "":
            return
        if line.strip().lower() == "cancel":
            CANCELLED.set()
            return


def _watch_cancel_file(cancel_file: str | None) -> None:
    if not cancel_file:
        return
    path = Path(cancel_file)
    while not CANCELLED.is_set():
        if path.exists():
            CANCELLED.set()
            return
        threading.Event().wait(0.2)


def _emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _log(message: str) -> None:
    sys.stderr.write(message.rstrip() + "\n")
    sys.stderr.flush()


def _model_dir(request: dict[str, Any]) -> str:
    value = request.get("model_dir") or os.environ.get("MEDIADESK_ASR_MODEL_DIR")
    if isinstance(value, str) and value:
        return value
    return str(Path.home() / ".mediadesk" / "models" / "faster-whisper")


def health() -> int:
    payload: dict[str, Any] = {"ok": False, "python": sys.version.split()[0]}
    try:
        import ctranslate2  # type: ignore
        import faster_whisper  # type: ignore

        payload["faster_whisper"] = getattr(faster_whisper, "__version__", "unknown")
        payload["ctranslate2"] = getattr(ctranslate2, "__version__", "unknown")
        payload["ok"] = True
    except Exception as error:  # noqa: BLE001 - 健康检查需报告任意导入错误
        payload["error"] = f"{type(error).__name__}: {error}"
    payload["model_dir"] = _model_dir({})
    _emit(payload)
    return 0 if payload["ok"] else 1


def _emit_error(code: str, message: str, **extra: Any) -> int:
    payload: dict[str, Any] = {"type": "error", "code": code, "message": message}
    payload.update(extra)
    _emit(payload)
    return 1


def transcribe(request: dict[str, Any]) -> int:
    audio_path = request.get("audio_path")
    if not isinstance(audio_path, str) or not audio_path:
        return _emit_error("MD_ASR_LOCAL_PROTOCOL", "缺少 audio_path")
    model_name = str(request.get("model") or "small")
    language = str(request.get("language") or "zh")
    device = str(request.get("device") or "cpu")
    compute_type = str(request.get("compute_type") or "int8")
    vad_filter = bool(request.get("vad_filter", True))
    model_dir = _model_dir(request)
    cancel_file = request.get("cancel_file")

    threading.Thread(target=_watch_cancel_file, args=(cancel_file,), daemon=True).start()
    signal.signal(signal.SIGINT, _handle_signal)
    try:
        signal.signal(signal.SIGTERM, _handle_signal)
    except (AttributeError, ValueError):
        pass

    try:
        from faster_whisper import WhisperModel  # type: ignore
    except Exception as error:  # noqa: BLE001
        return _emit_error(
            "MD_ASR_LOCAL_INSTALL",
            f"faster-whisper 不可用：{type(error).__name__}",
        )

    model_path = Path(model_dir) / model_name
    local_files_only = bool(request.get("local_files_only", True))
    model_ref = str(model_path) if model_path.exists() or local_files_only else model_name
    try:
        _log(f"loading model={model_name} device={device} compute_type={compute_type}")
        model = WhisperModel(
            model_ref,
            device=device,
            compute_type=compute_type,
            download_root=model_dir,
            local_files_only=local_files_only,
        )
    except Exception as error:  # noqa: BLE001
        return _emit_error(
            "MD_ASR_LOCAL_MODEL",
            f"模型加载失败：{type(error).__name__}",
            model=model_name,
            model_dir=model_dir,
        )

    if CANCELLED.is_set():
        return _emit_error("MD_ASR_LOCAL_CANCELLED", "已取消")

    try:
        segments, info = model.transcribe(
            audio_path,
            language=language,
            vad_filter=vad_filter,
            beam_size=int(request.get("beam_size", 5)),
        )
        duration_ms = 0
        for segment in segments:
            if CANCELLED.is_set():
                return _emit_error("MD_ASR_LOCAL_CANCELLED", "已取消")
            start_ms = int(round(segment.start * 1000))
            end_ms = int(round(segment.end * 1000))
            duration_ms = max(duration_ms, end_ms)
            _emit(
                {
                    "type": "segment",
                    "start_ms": start_ms,
                    "end_ms": end_ms,
                    "text": (segment.text or "").strip(),
                }
            )
        detected = getattr(info, "language", language) or language
        _emit(
            {
                "type": "done",
                "duration_ms": duration_ms,
                "provider": "local-faster-whisper",
                "model": model_name,
                "language": detected,
            }
        )
        return 0
    except Exception as error:  # noqa: BLE001
        return _emit_error(
            "MD_ASR_LOCAL_CRASH",
            f"转写失败：{type(error).__name__}",
        )


def main(argv: list[str]) -> int:
    try:
        sys.stdin.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    except AttributeError:
        pass
    if "--health" in argv:
        return health()
    line = sys.stdin.readline()
    if not line.strip():
        return _emit_error("MD_ASR_LOCAL_PROTOCOL", "空请求")
    try:
        request = json.loads(line)
    except json.JSONDecodeError:
        return _emit_error("MD_ASR_LOCAL_PROTOCOL", "请求不是合法 JSON")
    if not isinstance(request, dict):
        return _emit_error("MD_ASR_LOCAL_PROTOCOL", "请求必须是对象")
    threading.Thread(target=_watch_stdin_cancel, daemon=True).start()
    return transcribe(request)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
