"""Builds site/companies-using/ from data/tool-pages.json: one page per tool and an index page.
The deploy downloads a fresh copy of that file first. Run from the repo root: python site/build.py"""
from __future__ import annotations

import html
import json
import re
from datetime import datetime
from pathlib import Path
from urllib.parse import quote, urlencode

root = Path(__file__).resolve().parent.parent
SITE = "https://stonebridgeapi.com"
KEY = "https://rapidapi.com/stonebridgeapi-stonebridgeapi-default/api/career-site-jobs-api6/pricing"
HOST = "career-site-jobs-api6.p.rapidapi.com"
PLANS = [(1000, "The free plan"), (15000, "The $15 plan"), (60000, "The $45 plan"), (200000, "The $99 plan")]

GROUPS = {
    "Sales, marketing and support": ["Salesforce", "HubSpot", "Marketo", "Gong", "ZoomInfo", "Klaviyo", "Zendesk", "Gainsight", "Intercom", "WordPress"],
    "Finance, HR and operations": ["NetSuite", "SAP", "Workday", "QuickBooks", "ServiceNow"],
    "Data and analytics": ["Snowflake", "Databricks", "BigQuery", "Tableau", "Power BI", "Looker", "dbt", "Airflow", "Google Analytics", "Amplitude"],
    "Cloud and security": ["AWS", "Azure", "GCP", "Kubernetes", "Terraform", "Datadog", "Splunk", "Okta", "CrowdStrike"],
    "Engineering": ["Python", "React", "Node.js", "PostgreSQL", "MongoDB", "Kafka", "PyTorch", "LangChain"],
    "Product and teamwork": ["Jira", "Figma", "Notion", "Asana"],
}
LONG = {"GCP": "Google Cloud (GCP)"}
THE = {"United States", "United Kingdom", "Netherlands", "Philippines", "United Arab Emirates", "Czech Republic"}
e = html.escape
name = lambda t: LONG.get(t, t)
slug = lambda t: re.sub(r"[^a-z0-9]+", "-", t.lower()).strip("-")
day = lambda s: (lambda d: f"{d:%B} {d.day}, {d.year}")(datetime.fromisoformat(s.replace("Z", "+00:00")))
short = lambda s: (lambda d: f"{d:%b} {d.day}")(datetime.fromisoformat(s.replace("Z", "+00:00")))
plural = lambda n, one, many: f"{n:,} {one if n == 1 else many}"


def join(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def frame(title: str, desc: str, url: str, ld: list[dict], main: str, tool: str = "") -> str:
    """Header, footer and scripts come from the jobs page, so every page looks the same."""
    src = (root / "site" / "jobs" / "greenhouse" / "index.html").read_text(encoding="utf-8").replace("\r\n", "\n")
    icon = re.search(r'<link rel="icon"[^>]*>', src)[0]
    fonts = "\n".join(re.findall(r'<link [^>]*fonts\.[^>]*>', src))
    header = src[src.index("<body>"):src.index("<main>")]
    header = re.sub(r'<nav class="links".*?</nav>', '<nav class="links" aria-label="Main"><a href="/jobs/">Jobs API</a><a href="/jobs/search/">Free search</a>'
                    '<a href="/companies-using/" class="is-current">Companies using</a><a href="/jobs/#pricing">Pricing</a></nav>', header, flags=re.S)
    footer = src[src.index("<footer>"):]
    if tool:
        footer = footer.replace("Not affiliated with YouTube or Google.", f"Not affiliated with {e(tool)}.")
    data = "".join(f'<script type="application/ld+json">\n{json.dumps(x, indent=1, ensure_ascii=False).replace("</", "<" + chr(92) + "/")}\n</script>\n' for x in ld)
    click = f"""<script>
document.addEventListener('click', ev => {{
  const a = ev.target.closest('a'); if (!a) return;
  const to = a.dataset.go ?? (a.href.startsWith({json.dumps(KEY)}) ? 'tool-key' : null);
  if (to) navigator.sendBeacon?.('https://stonebridge-youtube-api.stonebridge-youtube-api.workers.dev/try/click?to=' + to);
}});
</script>
"""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{url}">
<link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{url}">
<meta property="og:type" content="website">
{icon}
{fonts}
<link rel="stylesheet" href="/css/docs.css">
<link rel="stylesheet" href="/css/tools.css">
{data}</head>
{header}{main}{footer.replace("</body>", click + "</body>")}"""


def crumbs(*parts) -> dict:
    return {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i + 1, "name": n, "item": SITE + p} for i, (n, p) in enumerate(parts)]}


def tool_page(tool: str, d: dict, data: dict, pages: list[str]) -> str:
    n, shown, updated, label = d["companies"], d["examples"], day(data["builtAt"]), name(tool)
    url = f"{SITE}/companies-using/{slug(tool)}/"
    us = dict(map(tuple, d["countries"])).get("United States", 0)
    title = f"Companies using {label} ({n:,}), each with a job ad as proof"
    if len(title) > 62:
        title = f"Companies using {label} ({n:,}), with proof"
    desc = f"{n:,} companies name {label} in their open job ads. See {len(shown)} of them free: the role, the place, the date and a link to the ad. Updated {updated}."
    credits = d["boards"] * 5
    plan = next(((c, p) for c, p in PLANS if credits <= c), None)
    covers = (f"{plan[1]} covers the full list, with website, open roles, locations and job links for each company." if plan
              else "The full list has the website, open roles, locations and job links for each company.")
    if plan and plan[0] > 1000:
        covers += " Start free with 200 companies a month."
    mail = "mailto:hello@stonebridgeapi.com?" + urlencode({"subject": f"List of companies using {label}", "body": "Country or region:\nAnything else to filter by (team, size of hiring, other tools):\n"}, quote_via=quote)
    search = lambda **k: "/jobs/search/?" + urlencode({"show": "companies", "tool": tool, **k}, quote_via=quote)
    rows = "".join(f"""<tr><th scope="row"><b>{e(x["company"])}</b><span>{e(x["website"])}</span></th><td data-l="Open role"><a href="{e(x["url"])}" rel="nofollow noopener" target="_blank">{e(x["title"])}</a></td><td data-l="Where">{e(x["location"] or "")}</td><td data-l="Open ads" class="n">{x["jobs"]:,}</td><td data-l="Posted" class="d">{short(x["postedAt"])}</td></tr>
""" for x in shown)
    first = join([x["company"] for x in shown[:5]])
    top_team = d["teams"][0] if d["teams"] else None
    bars = lambda items, link: "".join(f'<li>{link(k)}<span>{v:,}</span><i style="--w:{100 * v / items[0][1]:.0f}%"></i></li>' for k, v in items)
    faq = [
        (f"How many companies use {label}?", f"Only the makers of {label} know the full number. On {updated}, {n:,} of the {data['companies']:,} companies we read named {label} in a job ad that was open that day."),
        (f"How do you know a company uses {label}?", f"From its own job ads. When a company asks for {label} experience, it usually runs {label}. In some ads the company sells to {label} users or connects to it instead, so open the linked ad if that matters to you."),
        ("How fresh is the list?", f"We read the career sites every Monday, Wednesday and Friday. This page was updated on {updated}. A company drops off when its ads that name {label} close."),
        ("Can I get the list for one country or one team?", f"Yes. Filter by country, city, team, job title or a second tool. Of these {n:,} companies, {us:,} have such a job in the United States." if us else "Yes. Filter by country, city, team, job title or a second tool."),
        ("How do I download it?", "With a free key you can pull 200 companies a month into a spreadsheet, your app or your CRM. If you don't write code, email hello@stonebridgeapi.com with the tool and country, and we'll help you get the file."),
    ]
    ld = [
        crumbs(("Home", "/"), ("Companies using", "/companies-using/"), (label, f"/companies-using/{slug(tool)}/")),
        {"@context": "https://schema.org", "@type": "Dataset", "name": f"Companies using {label}", "description": desc, "url": url, "dateModified": data["builtAt"],
         "creator": {"@type": "Organization", "name": "Stonebridge API", "url": SITE + "/"}, "isAccessibleForFree": True,
         "variableMeasured": ["Company", "Website", "Open role", "Location", "Job ads naming the tool", "Date posted"]},
        {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in faq]},
    ]
    also = [(k, v) for k, v in d["alongside"] if k in pages][:6]
    near = next((g for g in GROUPS.values() if tool in g), [])
    others = [t for t in near if t != tool and t in pages][:8]
    main = f"""<main>
<section class="doc-hero"><div class="w">
<nav class="crumb" aria-label="Breadcrumb"><a href="/">Home</a><span class="sep">/</span><a href="/companies-using/">Companies using</a><span class="sep">/</span><span aria-current="page">{e(label)}</span></nav>
<h1>Companies using <span class="deckline">{e(label)}</span></h1>
<p class="doc-lead"><strong>{n:,} companies</strong> name {e(label)} in the job ads they have open right now. They include {e(first)}. Every row below links to a real ad, so you can check it yourself.</p>
<div class="cta-row tl-top"><a class="btn" data-go="tool-key" href="{KEY}">Get all {n:,} companies</a><span>200 a month free. Updated {updated} from {data['companies']:,} career sites.</span></div>

<div class="tl-wrap"><table class="tl">
<caption>The {len(shown)} companies with the most new ads naming {e(label)} in the last 30 days. Open ads counts only the ads that name it.</caption>
<thead><tr><th scope="col">Company</th><th scope="col">Open role</th><th scope="col">Where</th><th scope="col" class="n">Open ads</th><th scope="col" class="d">Posted</th></tr></thead>
<tbody>
{rows}</tbody></table></div>

<div class="tl-offer"><div><h2>Get all {n:,} companies{f", not just {len(shown)}" if n > len(shown) else ""}</h2><p>{covers}</p></div>
<div class="tl-acts"><a class="btn" data-go="tool-key" href="{KEY}">Get a free key</a><a class="sec-link" data-go="tool-email" href="{e(mail)}">No code? Email us</a></div></div>
</div></section>

<section class="band toned"><div class="w">
<div class="sec-head"><h2>Who they are</h2><p class="lead">Counts of companies, not job ads. One company can be in several countries and teams.</p></div>
<div class="tl-cols">
<div><h3>Where they are hiring</h3><ul class="tl-bars">{bars(d["countries"][:6], lambda k: f'<a rel="nofollow" data-go="tool-search" href="{e(search(location=k))}">{e(k)}</a>')}</ul></div>
<div><h3>Teams that name {e(label)}</h3><ul class="tl-bars">{bars(d["teams"][:6], lambda k: f'<a rel="nofollow" data-go="tool-search" href="{e(search(team=k))}">{e(k)}</a>')}</ul></div>
{f'<div><h3>Tools named next to it</h3><ul class="tl-bars">{bars(also, lambda k: f"""<a href="/companies-using/{slug(k)}/">{e(name(k))}</a>""")}</ul></div>' if also else ''}
</div>
<p class="tl-note">In the last 7 days these companies posted {plural(d["jobs7d"], "new job", "new jobs")} naming {e(label)}. In the last 30 days, {d["jobs30d"]:,} at {plural(d["companies30d"], "company", "companies")}.</p>
</div></section>

<section class="band"><div class="w">
<div class="sec-head"><h2>Pull the list with one request</h2><p class="lead">Add <code>location</code>, <code>team</code> or <code>title</code> to narrow it. Use <code>offset</code> for the next 200.</p></div>
<div class="code tl-code"><div class="cardbar"><span class="cardbar-title">Companies using {e(label)}</span><button class="copy" type="button" data-copy-from="#c-tool">Copy</button></div>
<pre id="c-tool">curl -G "https://{HOST}/v1/companies" \\
  --data-urlencode "tool={e(tool)}" -d days=365 -d limit=200 \\
  -H "x-rapidapi-key: YOUR_KEY" \\
  -H "x-rapidapi-host: {HOST}"</pre></div>
<div class="cta-row"><a class="btn" data-go="tool-key" href="{KEY}">Get a free key</a><a class="sec-link" rel="nofollow" data-go="tool-search" href="{e(search())}">Try it in the browser, no sign-up</a></div>
</div></section>

<section class="band toned" id="faq"><div class="w faq-layout">
<h2>Questions</h2>
<div class="faq">
{"".join(f"<div><h3>{e(q)}</h3><p>{e(a)}</p></div>" for q, a in faq)}
</div>
</div></section>

<section class="band"><div class="w">
<div class="sec-head"><h2>More lists</h2></div>
<p class="tl-links">{"".join(f'<a href="/companies-using/{slug(t)}/">Companies using {e(name(t))}</a>' for t in others)}<a href="/companies-using/">All {len(pages)} tools</a></p>
</div></section>
</main>

"""
    return frame(title, desc, url, ld, main, label)


def index_page(data: dict, pages: list[str]) -> str:
    updated = day(data["builtAt"])
    title = f"Companies using Salesforce, HubSpot, Snowflake and {len(pages) - 3} more tools"
    desc = f"Which companies use which software, read from the job ads of {data['companies']:,} companies. Pick a tool to see 25 companies with a link to a real ad. Updated {updated}."
    url = f"{SITE}/companies-using/"
    groups = "".join(f'<div class="tl-group"><h2>{e(g)}</h2><ul>' + "".join(
        f'<li><a href="/companies-using/{slug(t)}/">{e(name(t))}</a><span>{data["tools"][t]["companies"]:,}</span></li>' for t in sorted((t for t in ts if t in pages), key=lambda t: -data["tools"][t]["companies"])) + "</ul></div>\n"
        for g, ts in GROUPS.items() if any(t in pages for t in ts))
    main = f"""<main>
<section class="doc-hero"><div class="w">
<nav class="crumb" aria-label="Breadcrumb"><a href="/">Home</a><span class="sep">/</span><span aria-current="page">Companies using</span></nav>
<h1>Find companies by the <span class="deckline">software they use</span></h1>
<p class="doc-lead">When a company asks for Salesforce or Snowflake experience in a job ad, it usually runs it. We read the open ads of {data['companies']:,} companies three times a week and list who names what. Pick a tool to see 25 companies, each with a link to a real ad.</p>
<p class="tl-date">Updated {updated}. The number is how many companies name the tool in an open ad.</p>
<div class="tl-groups">
{groups}</div>
<div class="tl-offer"><div><h2>Need another tool, or one country?</h2><p>Search it free in the browser, or email us what you sell and where. We'll tell you how many companies match.</p></div>
<div class="tl-acts"><a class="btn" data-go="tool-search" href="/jobs/search/?show=companies">Search companies</a><a class="sec-link" data-go="tool-email" href="mailto:hello@stonebridgeapi.com?subject=Company%20list">Email us</a></div></div>
</div></section>
</main>

"""
    ld = [crumbs(("Home", "/"), ("Companies using", "/companies-using/")),
          {"@context": "https://schema.org", "@type": "ItemList", "itemListElement": [
              {"@type": "ListItem", "position": i + 1, "name": f"Companies using {name(t)}", "url": f"{SITE}/companies-using/{slug(t)}/"} for i, t in enumerate(pages)]}]
    return frame(title, desc, url, ld, main)


def build(out: Path | None = None) -> list[str]:
    data = json.loads((root / "data" / "tool-pages.json").read_text(encoding="utf-8"))
    for t in data["tools"].values():  # job boards' own labels, not company names
        t["examples"] = [x for x in t["examples"] if not re.search(r"job posts|job board|job wrapping|referrals|\binternal\b|third-party", x["company"], re.I)]
    out = out or root / "site" / "companies-using"
    pages = [t for ts in GROUPS.values() for t in ts if len(data["tools"].get(t, {}).get("examples", [])) >= 10]
    if len(pages) < 30:
        raise SystemExit(f"Only {len(pages)} tools have enough companies; not building from this file.")
    for path, text in [("", index_page(data, pages)), *((slug(t), tool_page(t, data["tools"][t], data, pages)) for t in pages)]:
        (out / path).mkdir(parents=True, exist_ok=True)
        (out / path / "index.html").write_text(text, encoding="utf-8", newline="\n")
    return [f"{SITE}/companies-using/"] + [f"{SITE}/companies-using/{slug(t)}/" for t in pages]
