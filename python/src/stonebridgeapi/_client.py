"""Tiny HTTP client for the Stonebridge YouTube APIs (they run on Apify).

Standard library only, so installing this package never fights your other dependencies.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any, Dict, Iterable, List, Optional
from urllib.parse import quote

from ._errors import AuthenticationError, InsufficientCreditError, StonebridgeError

ACTOR_ID = "stonebridgeapi~youtube-transcript-api"
API_BASE = "https://api.apify.com/v2"
TOKEN_ENV_VARS = ("STONEBRIDGE_API_TOKEN", "APIFY_TOKEN", "APIFY_API_TOKEN")
BATCH_SIZE = 100          # videos per run; one run-sync call must finish within Apify's 300 s limit
RUN_MEMORY_MB = 256       # plenty for this Actor; asking for less keeps runs fast to start
USER_AGENT = "stonebridgeapi-python/{version}"

RUNNING = {"READY", "RUNNING", "TIMING-OUT", "ABORTING"}
PAGE = 1000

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

    # ---- any Actor: start a run, wait for it (no 300-second limit), read every result ----

    # Split out so tests can replace the network call.
    def _request(self, method: str, url: str, token: str, payload: Optional[Dict[str, Any]] = None) -> Any:
        from . import __version__

        req = urllib.request.Request(
            url,
            data=None if payload is None else json.dumps(payload).encode("utf-8"),
            method=method,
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
            raise StonebridgeError(f"Apify API returned HTTP {e.code}. {detail}".strip()) from None
        except urllib.error.URLError as e:
            raise StonebridgeError(f"Could not reach the Apify API: {e.reason}") from None
        return json.loads(body) if body else None

    def call(self, actor_id: str, run_input: Dict[str, Any], max_charge_usd: Optional[float] = None) -> List[Dict[str, Any]]:
        """Run any Stonebridge Actor (e.g. "stonebridgeapi~youtube-comments-scraper"), wait until it
        finishes and return all its result items. max_charge_usd stops the run at that spend."""
        token = resolve_token(self._token)
        clean = {k: v for k, v in run_input.items() if v is not None}
        url = f"{self.base_url}/acts/{actor_id}/runs?waitForFinish=60"
        if max_charge_usd is not None:
            url += f"&maxTotalChargeUsd={quote(str(max_charge_usd))}"
        run = (self._request("POST", url, token, clean) or {}).get("data") or {}
        while run.get("status") in RUNNING:
            run = (self._request("GET", f"{self.base_url}/actor-runs/{run['id']}?waitForFinish=60", token) or {}).get("data") or {}
        if not run.get("id"):
            raise StonebridgeError("Unexpected response from the Apify API.")
        if run.get("status") != "SUCCEEDED":
            raise StonebridgeError(f"The run ended with status {run.get('status')}. "
                                   f"Details: https://console.apify.com/view/runs/{run['id']}")
        items: List[Dict[str, Any]] = []
        offset = 0
        while True:
            page = self._request("GET", f"{self.base_url}/datasets/{run['defaultDatasetId']}/items"
                                        f"?clean=true&offset={offset}&limit={PAGE}", token)
            if not isinstance(page, list):
                raise StonebridgeError("Unexpected dataset response from the Apify API.")
            items.extend(page)
            if len(page) < PAGE:
                return items
            offset += PAGE
