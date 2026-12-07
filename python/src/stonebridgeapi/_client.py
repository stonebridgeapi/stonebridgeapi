"""Tiny HTTP client for the Stonebridge YouTube Transcript API (runs on Apify).

Standard library only, so installing this package never fights your other dependencies.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any, Dict, Iterable, List, Optional

from ._errors import AuthenticationError, InsufficientCreditError, StonebridgeError

ACTOR_ID = "stonebridgeapi~youtube-transcript-api"
API_BASE = "https://api.apify.com/v2"
TOKEN_ENV_VARS = ("STONEBRIDGE_API_TOKEN", "APIFY_TOKEN", "APIFY_API_TOKEN")
BATCH_SIZE = 100          # videos per run; one run-sync call must finish within Apify's 300 s limit
RUN_MEMORY_MB = 256       # plenty for this Actor; asking for less keeps runs fast to start
USER_AGENT = "stonebridgeapi-python/{version}"

TOKEN_HELP = (
    "No API token found. Get a free one at https://console.apify.com/settings/integrations "
    "and set it as the APIFY_TOKEN environment variable (or pass token=...)."
)


def resolve_token(token: Optional[str]) -> str:
    if token:
        return token
    for name in TOKEN_ENV_VARS:
        value = os.environ.get(name)
        if value:
            return value.strip()
    raise AuthenticationError(TOKEN_HELP)


class Client:
    """Runs the transcript Actor and returns its result items."""

    def __init__(self, token: Optional[str] = None, timeout: float = 320.0, base_url: str = API_BASE):
        self._token = token
        self.timeout = timeout
        self.base_url = base_url.rstrip("/")

    # Split out so tests can replace the network call.
    def _post(self, url: str, payload: Dict[str, Any], token: str) -> List[Dict[str, Any]]:
        from . import __version__

        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            method="POST",
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
                "User-Agent": USER_AGENT.format(version=__version__),
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                body = resp.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = json.loads(e.read().decode("utf-8")).get("error", {}).get("message", "")
            except Exception:
                pass
            if e.code == 401:
                raise AuthenticationError(f"The API token was rejected (HTTP 401). {TOKEN_HELP}") from None
            if e.code == 402:
                raise InsufficientCreditError(
                    "Your Apify account is out of credit (HTTP 402). Check your plan and usage at "
                    "https://console.apify.com/billing." + (f" Details: {detail}" if detail else "")
                ) from None
            raise StonebridgeError(f"Transcript API returned HTTP {e.code}. {detail}".strip()) from None
        except urllib.error.URLError as e:
            raise StonebridgeError(f"Could not reach the transcript API: {e.reason}") from None
        data = json.loads(body) if body else []
        if not isinstance(data, list):
            raise StonebridgeError(f"Unexpected response from the transcript API: {body[:200]}")
        return data

    def run(self, videos: Iterable[str], **options: Any) -> List[Dict[str, Any]]:
        """Fetch transcripts for many videos. Returns the Actor's result items (any order)."""
        token = resolve_token(self._token)
        videos = [v for v in videos if v]
        url = (f"{self.base_url}/acts/{ACTOR_ID}/run-sync-get-dataset-items"
               f"?memory={RUN_MEMORY_MB}&timeout=300&clean=true")
        payload_base = {k: v for k, v in options.items() if v is not None}
        items: List[Dict[str, Any]] = []
        for i in range(0, len(videos), BATCH_SIZE):
            chunk = videos[i:i + BATCH_SIZE]
            items.extend(self._post(url, {**payload_base, "videos": chunk}, token))
        return items
