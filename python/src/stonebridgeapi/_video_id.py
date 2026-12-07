"""Accept an 11-character video ID or any common YouTube URL form."""
from __future__ import annotations

import re
from typing import Optional
from urllib.parse import parse_qs, urlparse

VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


def extract_video_id(value: str) -> Optional[str]:
    v = (value or "").strip()
    if VIDEO_ID_RE.match(v):
        return v
    if not v.startswith(("http://", "https://")):
        v = "https://" + v
    try:
        u = urlparse(v)
    except ValueError:
        return None
    host = (u.hostname or "").lower()
    for prefix in ("www.", "m.", "music."):
        if host.startswith(prefix):
            host = host[len(prefix):]
    if host == "youtu.be":
        cand = u.path.lstrip("/").split("/")[0]
        return cand if VIDEO_ID_RE.match(cand) else None
    if host in ("youtube.com", "youtube-nocookie.com"):
        q = parse_qs(u.query).get("v")
        if q and VIDEO_ID_RE.match(q[0]):
            return q[0]
        parts = [p for p in u.path.split("/") if p]
        if len(parts) >= 2 and parts[0] in ("shorts", "embed", "live", "v", "e"):
            return parts[1] if VIDEO_ID_RE.match(parts[1]) else None
    return None
