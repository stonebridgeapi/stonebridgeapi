"""Jobs from company career sites. Served on RapidAPI, with its own key (RAPIDAPI_KEY)."""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Sequence, Union
from urllib.parse import urlencode

from ._client import USER_AGENT
from ._errors import AuthenticationError, InsufficientCreditError, StonebridgeError

JOBS_HOST = "career-site-jobs-api6.p.rapidapi.com"
JOBS_PAGE = "https://rapidapi.com/stonebridgeapi-stonebridgeapi-default/api/career-site-jobs-api6/pricing"
JOBS_KEY_HELP = (
    f"The jobs API uses a RapidAPI key. Subscribe to the free plan (1,000 jobs a month) at {JOBS_PAGE} "
    "and set the key as the RAPIDAPI_KEY environment variable (or pass rapidapi_key=...)."
)

Words = Union[str, Sequence[str], None]


# Split out so tests can replace the network call.
def _open(url: str, headers: Dict[str, str], timeout: float) -> str:
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8")


def _get(path: str, params: Dict[str, Any], rapidapi_key: Optional[str], timeout: float) -> List[Dict[str, Any]]:
    from . import __version__

    key = (rapidapi_key or os.environ.get("RAPIDAPI_KEY") or "").strip()
    if not key:
        raise AuthenticationError(f"No RapidAPI key found. {JOBS_KEY_HELP}")
    query: Dict[str, str] = {}
    for name, value in params.items():
        if value is None or value == "" or value == []:
            continue
        if isinstance(value, bool):
            query[name] = "true" if value else "false"
        elif isinstance(value, (str, int)):
            query[name] = str(value)
        else:
            query[name] = ",".join(str(v) for v in value)
    headers = {"x-rapidapi-key": key, "x-rapidapi-host": JOBS_HOST, "User-Agent": USER_AGENT.format(version=__version__)}
    try:
        body = _open(f"https://{JOBS_HOST}{path}?{urlencode(query)}", headers, timeout)
    except urllib.error.HTTPError as e:
        try:
            detail = str(json.loads(e.read().decode("utf-8")).get("message") or "")
        except Exception:  # noqa: BLE001 - the body is only used to explain the error
            detail = ""
        if e.code in (401, 403):
            raise AuthenticationError(" ".join(filter(None, [f"RapidAPI refused the key (HTTP {e.code}).", detail, JOBS_KEY_HELP]))) from None
        if e.code == 429:
            raise InsufficientCreditError(" ".join(filter(None, ["RapidAPI says the plan's limit is used up (HTTP 429).", detail, f"Plans: {JOBS_PAGE}"]))) from None
        raise StonebridgeError(f"Jobs API returned HTTP {e.code}. {detail}".strip()) from None
    except urllib.error.URLError as e:
        raise StonebridgeError(f"Could not reach the jobs API: {e.reason}") from None
    data = json.loads(body) if body else None
    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        raise StonebridgeError("Unexpected response from the jobs API.")
    return data["items"]


def search_jobs(
    title: Words = None,
    *,
    location: Words = None,
    team: Words = None,
    tool: Words = None,
    company: Words = None,
    ats: Words = None,
    exclude: Words = None,
    days: Optional[int] = None,
    remote: bool = False,
    salary: bool = False,
    per_company: Optional[int] = None,
    description: bool = True,
    limit: int = 25,
    offset: int = 0,
    rapidapi_key: Optional[str] = None,
    timeout: float = 90.0,
) -> List[Dict[str, Any]]:
    """Open jobs from 16,000+ company career sites (Greenhouse, Lever, Ashby, Recruitee, Personio,
    Teamtailor, Pinpoint, Gem), newest first, each with `url`, the company's own posting.

    One credit per job on RapidAPI; 1,000 a month are free. Text filters take a string or a list.
    title: words in the job title; any one matches. tool: software named in the ad, e.g. "Salesforce".
    days: posted in the last N days. salary=True: only jobs with published pay. limit: up to 500.
    """
    return _get("/v1/jobs", {
        "title": title, "location": location, "team": team, "tool": tool, "company": company, "ats": ats,
        "exclude": exclude, "days": days, "remote": remote or None, "salary": salary or None,
        "perCompany": per_company, "description": description, "limit": limit, "offset": offset or None,
    }, rapidapi_key, timeout)


def hiring_companies(
    team: Words = None,
    *,
    title: Words = None,
    tool: Words = None,
    location: Words = None,
    ats: Words = None,
    days: int = 30,
    min_jobs: int = 1,
    limit: int = 25,
    offset: int = 0,
    rapidapi_key: Optional[str] = None,
    timeout: float = 90.0,
) -> List[Dict[str, Any]]:
    """Companies hiring for a team, role, tool or country, most matching jobs first: matching jobs with links,
    all open jobs, new jobs in 7 and 30 days, growing teams and the tools named in their job ads.

    Five credits per company on RapidAPI. limit: up to 200.
    """
    return _get("/v1/companies", {
        "team": team, "title": title, "tool": tool, "location": location, "ats": ats, "days": days,
        "minJobs": min_jobs, "limit": limit, "offset": offset or None,
    }, rapidapi_key, timeout)
