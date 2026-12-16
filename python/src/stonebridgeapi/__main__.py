"""Command line: python -m stonebridgeapi URL [URL ...] [--lang de,en] [--translate es] [--format text|srt|vtt|json]"""
from __future__ import annotations

import argparse
import json
import sys

from . import __version__, get_transcripts
from ._errors import StonebridgeError


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="stonebridgeapi", description="Get YouTube transcripts (works from any server).")
    p.add_argument("videos", nargs="+", help="YouTube URLs or 11-character video IDs")
    p.add_argument("--lang", help='language code or preference list, e.g. "en" or "de,en"')
    p.add_argument("--translate", metavar="LANG", help='translate into this language, e.g. "es"')
    p.add_argument("--format", default="text", choices=["text", "srt", "vtt", "json"])
    p.add_argument("--strict", action="store_true", help="fail instead of falling back to the default language")
    p.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    a = p.parse_args(argv)
    fmt = {"text": "text", "srt": "srt", "vtt": "vtt", "json": "all"}[a.format]
    try:
        results = get_transcripts(a.videos, a.lang, translate_to=a.translate,
                                  fallback_to_default=not a.strict, output_format=fmt)
    except StonebridgeError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    if a.format == "json":
        print(json.dumps([r.to_dict() for r in results], ensure_ascii=False, indent=2))
    failed = 0
    for r in results:
        if not r.ok:
            failed += 1
            print(f"{r.input}: {r.status}: {r.error}", file=sys.stderr)
        elif r.translation_status == "failed":
            print(f"{r.input}: not translated, this is the original ({r.translation_error})", file=sys.stderr)
        if r.ok and a.format != "json":
            body = {"text": r.text, "srt": r.srt, "vtt": r.vtt}[a.format] or ""
            if len(results) > 1:
                print(f"# {r.title or r.video_id}")
            print(body)
    return 1 if failed and failed == len(results) else 0


if __name__ == "__main__":
    sys.exit(main())
