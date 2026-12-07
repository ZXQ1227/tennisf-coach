"""Compile registered WXML/WXSS using the installed WeChat native compilers."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import tempfile


def main() -> None:
    """Validate page templates and styles without opening a GUI or uploading code."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--compiler-root",
        type=Path,
        default=Path(
            "/Applications/wechatwebdevtools.app/Contents/Resources/"
            "package.nw/node_modules/wcc-exec"
        ),
    )
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    pages = json.loads((root / "app.json").read_text())["pages"]
    dependencies = [str(p.relative_to(root)) for p in (root / "pages").rglob("*.wxs")]
    with tempfile.TemporaryDirectory(prefix="tennisf-compile-") as output:
        for compiler, inputs in (
            ("wcc", [p + ".wxml" for p in pages] + dependencies),
            ("wcsc", ["app.wxss"] + [p + ".wxss" for p in pages]),
        ):
            executable = args.compiler_root / compiler
            if not executable.is_file():
                raise SystemExit(f"Compiler not found: {executable}")
            result = subprocess.run(
                [str(executable), "-o", str(Path(output) / (compiler + ".js")), *inputs],
                cwd=root,
                text=True,
                capture_output=True,
                check=False,
            )
            if result.returncode:
                raise SystemExit(result.stdout + result.stderr)
            print(f"PASS: {compiler}, {len(inputs)} input files")
    print(f"PASS: {len(pages)} registered pages compiled; no upload performed.")


if __name__ == "__main__":
    main()
