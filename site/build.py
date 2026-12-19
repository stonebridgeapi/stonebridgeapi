"""Builds site/llms-full.txt, the /companies-using/ pages and their sitemap entries. Run from the repo root: python site/build.py"""
import json
from pathlib import Path

import tools

root = Path(__file__).resolve().parent.parent
parts = [
    (root / "site" / "llms.txt").read_text(encoding="utf-8"),
    "\n\n---\n\n" + (root / "README.md").read_text(encoding="utf-8"),
    "\n\n---\n\n" + (root / "python" / "README.md").read_text(encoding="utf-8"),
    "\n\n---\n\n" + (root / "js" / "README.md").read_text(encoding="utf-8"),
]
(root / "site" / "llms-full.txt").write_text("".join(parts), encoding="utf-8", newline="\n")
print("llms-full.txt", sum(len(p) for p in parts), "chars")

urls = tools.build()
day = json.loads((root / "data" / "tool-pages.json").read_text(encoding="utf-8"))["builtAt"][:10]
sitemap = root / "site" / "sitemap.xml"
xml = sitemap.read_text(encoding="utf-8")
head = xml[: xml.index("  <!-- tools -->") if "<!-- tools -->" in xml else xml.index("</urlset>")]
body = "".join(f"  <url>\n    <loc>{u}</loc>\n    <lastmod>{day}</lastmod>\n  </url>\n" for u in urls)
sitemap.write_text(f"{head}  <!-- tools -->\n{body}</urlset>\n", encoding="utf-8", newline="\n")
print(len(urls), "tool pages")
