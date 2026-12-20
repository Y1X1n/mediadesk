import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from distribute import APP, BUNDLE, PREFIX, source_archive, verify_app


class ShippingTests(unittest.TestCase):
    def test_allowlist(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            (root / "scripts").mkdir()
            allowed = root / "app.go"
            allowed.write_text("package main")
            private = root / ".env"
            private.write_text("sample-only")
            manifest = root / "scripts/source-files.json"
            archive = root / "test.zip"
            manifest.write_text(json.dumps({".": ["app.go"]}))
            source_archive(root, archive)
            with zipfile.ZipFile(archive) as z:
                self.assertEqual(z.namelist(), [PREFIX + "app.go"])
            allowed.write_text("sk-" + "a" * 42)
            with self.assertRaises(ValueError):
                source_archive(root, archive)
            allowed.unlink()
            allowed.symlink_to(private)
            with self.assertRaises(ValueError):
                source_archive(root, archive)
            manifest.write_text(json.dumps({".": [".env"]}))
            with self.assertRaises(ValueError):
                source_archive(root, archive)

    def test_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "test.zip"
            with zipfile.ZipFile(archive, "w") as z:
                for name in BUNDLE:
                    z.writestr(APP + name, b"fixture")
            verify_app(archive)
            with zipfile.ZipFile(archive, "a") as z:
                z.writestr(APP + "MacOS/notes.txt", b"fixture")
            with self.assertRaises(ValueError):
                verify_app(archive)


if __name__ == "__main__":
    unittest.main()
