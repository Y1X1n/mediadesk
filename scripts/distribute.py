import json
import os
import re
import shutil
import stat
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = "MediaDesk-Source.zip"
PREFIX = "MediaDesk/"
APP = "MediaDesk 编导工作台.app/Contents/"
BUNDLE = {"Info.plist", "MacOS/Editorial", "MacOS/mediadesk-editorial", "_CodeSignature/CodeResources",
          "_CodeSignature/CodeDirectory", "_CodeSignature/CodeRequirements", "_CodeSignature/CodeSignature"}
FORBIDDEN = re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?<![a-zA-Z0-9])sk-[A-Za-z0-9_-]{40,}")


def validate(name, data):
    if (str(Path.home()).encode() in data or str(ROOT).encode() in data
            or FORBIDDEN.search(data) or data.startswith(b"SQLite format 3\x00")):
        raise ValueError(f"Local data or credentials in {name}")


def source_archive(root, archive):
    manifest = root / "scripts/source-files.json"
    if manifest.is_symlink():
        raise ValueError("Unexpected manifest link")
    groups = json.loads(manifest.read_text())
    seen = set()
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as out:
        for folder, names in groups.items():
            for name in names:
                rel = Path(folder) / name
                src = root / rel
                if (rel.is_absolute() or ".." in rel.parts or rel in seen or not src.is_file()
                        or src.resolve() != src or src.stat().st_nlink != 1
                        or {".git", "build", "dist", ".mediadesk-private", "node_modules"} & set(rel.parts)
                        or rel.name.startswith(".env") or rel.name in {"bridge.json", "secrets.json"}
                        or src.suffix in {".db", ".sqlite", ".log", ".zip", ".pem", ".key"}):
                    raise ValueError(f"Invalid source entry {rel}")
                data = src.read_bytes()
                data.decode("utf-8")
                validate(rel, data)
                seen.add(rel)
                info = zipfile.ZipInfo(PREFIX + rel.as_posix())
                info.external_attr = (0o100755 if src.stat().st_mode & 0o111 else 0o100644) << 16
                out.writestr(info, data, zipfile.ZIP_DEFLATED)
    print(f"Verified {len(seen)} source files", flush=True)


def verify_app(archive):
    files = set()
    with zipfile.ZipFile(archive) as z:
        for entry in z.infolist():
            if entry.is_dir():
                raise ValueError("Unexpected directory record")
            if (not entry.filename.startswith(APP) or entry.filename in files
                    or stat.S_ISLNK(entry.external_attr >> 16)):
                raise ValueError("Unexpected app member")
            files.add(entry.filename)
            validate(entry.filename, z.read(entry))
    required = {APP + name for name in BUNDLE if not name.startswith("_") or name.endswith("CodeResources")}
    if not required <= files <= {APP + name for name in BUNDLE}:
        raise ValueError(f"Unexpected bundle layout {files}")


def distribute():
    out = ROOT / "build/distribution"
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        source = work / SOURCE
        source_archive(ROOT, source)
        subprocess.run(["unzip", "-q", str(source)], cwd=work, check=True)
        tree = work / PREFIX
        subprocess.run(["make", "editorial-package"], cwd=tree, check=True)
        app, = (tree / "build/director/MediaDesk-编导工作台").glob("*.zip")
        verify_app(app)
        for artifact in (source, app):
            with tempfile.NamedTemporaryFile(dir=out, delete=False) as handle:
                with artifact.open("rb") as raw:
                    shutil.copyfileobj(raw, handle)
            os.replace(handle.name, out / artifact.name)


if __name__ == "__main__":
    distribute()
