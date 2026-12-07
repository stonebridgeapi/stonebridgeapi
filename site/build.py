"""Builds site/llms-full.txt from the READMEs. Run from the repo root: python site/build.py"""
from pathlib import Path

root = Path(__file__).resolve().parent.parent
parts = [
    (root / "site" / "llms.txt").read_text(encoding="utf-8"),
    "\n\n---\n\n" + (root / "README.md").read_text(encoding="utf-8"),
    "\n\n---\n\n" + (root / "python" / "README.md").read_text(encoding="utf-8"),
    "\n\n---\n\n" + (root / "js" / "README.md").read_text(encoding="utf-8"),
]
(root / "site" / "llms-full.txt").write_text("".join(parts), encoding="utf-8", newline="\n")
print("llms-full.txt", sum(len(p) for p in parts), "chars")
