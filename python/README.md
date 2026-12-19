# stonebridgeapi: YouTube transcripts that work from servers

<!-- mcp-name: io.github.stonebridgeapi/youtube-transcript -->

Get the transcript of any YouTube video from **AWS, Google Cloud, Azure, Vercel, Render, Railway, Fly.io, Heroku, DigitalOcean or GitHub Actions**, where `youtube-transcript-api` and `yt-dlp` get blocked.

```bash
pip install stonebridgeapi
```

The same package also does YouTube **search, comments, video details, channel details and whole-channel transcripts**: see [More YouTube data](#more-youtube-data).

Already using `youtube-transcript-api`? Change one line:

```diff
- from youtube_transcript_api import YouTubeTranscriptApi
+ from stonebridgeapi import YouTubeTranscriptApi

  ytt_api = YouTubeTranscriptApi()
  fetched = ytt_api.fetch("dQw4w9WgXcQ", languages=["en"])
  for snippet in fetched:
      print(snippet.start, snippet.text)
```

`fetch()`, `FetchedTranscript`, `FetchedTranscriptSnippet`, `to_raw_data()`, `NoTranscriptFound`, `TranscriptsDisabled` and `CouldNotRetrieveTranscript` all work the same, so your existing code and `except` blocks keep working.

It asks YouTube directly first, through `youtube-transcript-api` itself and with your `proxy_config` if you pass one, which costs nothing. So it keeps working on your laptop with no token. When YouTube refuses the request (`RequestBlocked`, `IpBlocked`, a captcha, an empty result), it fetches the transcript through Stonebridge on your `APIFY_TOKEN` instead. A missing language or a bad video ID never goes to Stonebridge. On servers you know are blocked, pass `direct=False` or set `STONEBRIDGE_DIRECT=0` to skip the first try. `fetch_many()` sends only the videos YouTube refused to Stonebridge, in one request.

## The errors this fixes

If you call YouTube from a cloud server you have probably seen one of these:

```
youtube_transcript_api._errors.RequestBlocked:
Could not retrieve a transcript for the video https://www.youtube.com/watch?v=dQw4w9WgXcQ! This is most likely caused by:

YouTube is blocking requests from your IP. This usually is due to one of the following reasons:
- You have done too many requests and your IP has been blocked by YouTube
- You are doing requests from an IP belonging to a cloud provider (like AWS, Google Cloud Platform, Azure, etc.). Unfortunately, most IPs from cloud providers are blocked by YouTube.
```

```
youtube_transcript_api._errors.IpBlocked: Could not retrieve a transcript for the video ...
```

```
ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.
```

```
yt_dlp.utils.DownloadError: Unable to download video subtitles for 'en': HTTP Error 429: Too Many Requests
```

YouTube blocks the watch page and player API for most datacenter IP addresses. Your code works on your laptop, then fails in production. `stonebridgeapi` sends the request through the Stonebridge transcript API instead, which is built to run from servers. No proxies, no cookies, no YouTube login and no Google API key.

Works from AWS, Google Cloud, Azure, Vercel, Render and any other host. **Same code, same output, no proxies, no cookies, no banned accounts.** Lookups that fail cost nothing.

## Setup

1. Create a free Apify account and copy your API token from **Settings → API & Integrations**: https://console.apify.com/settings/integrations
2. Set it as an environment variable:

```bash
export APIFY_TOKEN=apify_api_...
```

Or pass it in code: `YouTubeTranscriptApi(token="apify_api_...")` / `get_transcript(..., token="...")`.

## Simple API

```python
from stonebridgeapi import get_transcript, get_transcripts

t = get_transcript("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
print(t.title, t.language, t.is_auto_generated)
print(t.text)                     # the whole transcript as one string
for s in t.segments:              # timestamped segments, in seconds
    print(s.start, s.end, s.text)
for c in t.chapters:              # the video's chapters, when it has them
    print(c.start, c.title)
```

Many videos in one request (up to 32 fetched in parallel):

```python
results = get_transcripts(
    ["dQw4w9WgXcQ", "https://youtu.be/kJQP7kiw5Fk", "https://www.youtube.com/shorts/VIDEO_ID"],
    language=["de", "en"],        # German if the video has it, otherwise English
)
for r in results:
    if r.ok:
        print(r.video_id, r.language, len(r.text))
    else:
        print(r.video_id, r.status, r.error)   # no_transcript / invalid_input / error
```

Subtitle files:

```python
t = get_transcript("dQw4w9WgXcQ", output_format="srt")   # or "vtt", or "all"
open("video.srt", "w", encoding="utf-8").write(t.srt)
```

Translate into any of 100+ languages, at no extra cost:

```python
t = get_transcript("https://www.youtube.com/watch?v=dQw4w9WgXcQ", translate_to="es", output_format="srt")
print(t.srt)                                   # Spanish subtitles with the original timings
print(t.translation_status, t.original_language, t.original_text)
```

Captions the video already has in that language are used first (`translation_status` is `not_needed`); otherwise the transcript is machine translated. If a translation fails you get the original transcript and `translation_status` is `failed`.

Accepted inputs: 11-character video IDs, `youtube.com/watch?v=`, `youtu.be/`, `/shorts/`, `/live/`, `/embed/` and `m.youtube.com` links.

## More YouTube data

The same token runs these. Each call starts a run on Apify, waits for it (no time limit) and returns plain dicts you can pass to `pandas.DataFrame(rows)`.

```python
from stonebridgeapi import search, comments, video_details, channels, channel_transcripts

# Search, with the full transcript of each video ($1.50 / 1,000 results + $2 / 1,000 transcripts)
videos = search("n8n tutorial", 20, upload_date="month", sort_by="views", include_transcripts=True)
for v in videos:
    print(v["rank"], v["title"], v["viewCount"], v.get("transcriptStatus"))

# Comments and replies ($1 / 1,000)
rows = comments("https://www.youtube.com/watch?v=dQw4w9WgXcQ", 500, sort_by="newest", include_replies=True)
print(rows[0]["author"], rows[0]["likeCount"], rows[0]["text"])

# Video details for videos or a whole channel ($1.50 / 1,000 videos)
stats = video_details(["https://www.youtube.com/@freecodecamp/videos"], max_videos_per_source=50)
print(stats[0]["title"], stats[0]["viewCount"], stats[0]["likeCount"], stats[0]["publishDate"])

# Channel details: subscribers, total views, links, business email yes/no ($1 / 1,000 channels)
chans = channels(["@mkbhd", "https://www.youtube.com/@veritasium"], search_queries=["n8n tutorial"], max_channels_per_query=20)
print(chans[0]["title"], chans[0]["subscriberCount"], chans[0]["viewCount"], chans[0]["hasBusinessEmail"])

# Every transcript from a channel or playlist, newest first ($2 / 1,000)
for t in channel_transcripts("https://www.youtube.com/@freecodecamp", 10, "en"):
    print(t.title, t.ok, len(t.text))
```

| Function | Main options |
|---|---|
| `search(queries, max_results=20)` | `sort_by` (`relevance`, `views`), `upload_date` (`hour`, `today`, `week`, `month`, `year`), `duration` (`short`, `medium`, `long`), `include_shorts`, `only_with_captions`, `only_live`, `include_transcripts`, `transcript_language` |
| `comments(videos, max_comments=100)` | `sort_by` (`top`, `newest`), `include_replies`, `max_replies_per_comment` |
| `video_details(videos)` | `max_videos_per_source`, `include_transcripts`, `transcript_language` |
| `channels(channels=None)` | `search_queries`, `max_channels_per_query` (20), `include_latest_videos`, `max_latest_videos` (10) |
| `channel_transcripts(channels, max_videos=20, language=None)` | `output_format` (`text`, `segments`, `srt`, `vtt`, `all`) |

Every function also takes `max_charge_usd` (stop the run at that spend) and `token`. Videos, channels and playlists can be links, IDs or `@handles`.

YouTube sometimes refuses comment and video-details requests (HTTP 403). Those lookups are free and come back with an `error` field; running them again often works.

`channels()` also takes video links (you get the video's channel); `get_channels()` is the same function. `viewCount` and `videoCount` are exact; `subscriberCount` is rounded the way YouTube shows it and `None` when the channel hides it. `hasBusinessEmail` only says whether the channel has one; the email itself is never returned. Channels that are not found or terminated are free, and `latestVideos` is free.

## Jobs from company career sites

350,000+ open jobs at 16,000+ companies, read from the companies' own job boards on Greenhouse, Lever, Ashby, Recruitee, Personio, Teamtailor, Pinpoint and Gem. Refreshed three times a week.

```python
from stonebridgeapi import search_jobs, hiring_companies

# Needs RAPIDAPI_KEY. 1,000 jobs a month are free: https://rapidapi.com/stonebridgeapi-stonebridgeapi-default/api/career-site-jobs-api6/pricing
for job in search_jobs("data engineer", location="Germany", days=7, limit=20):
    print(job["title"], job["company"], job["url"])

# Companies hiring sales people that name Salesforce in their job ads
for c in hiring_companies("Sales", tool="Salesforce", location="United States", limit=10):
    print(c["company"], c["matchingJobs"], c["newJobs30d"])
```

| Function | Options |
|---|---|
| `search_jobs(title=None, limit=25)` | `location`, `team`, `tool`, `company`, `ats`, `exclude`, `days`, `remote`, `salary`, `per_company`, `description`, `offset` |
| `hiring_companies(team=None, limit=25)` | `title`, `tool`, `location`, `ats`, `days`, `min_jobs`, `offset` |

Text options take a string or a list. One job is one credit and one company is five. Searches that find nothing cost nothing. Every filter and field: https://stonebridgeapi.com/jobs/

## Command line

```bash
stonebridgeapi https://youtu.be/dQw4w9WgXcQ                 # plain text
stonebridgeapi dQw4w9WgXcQ --lang de,en --format srt > rick.srt
stonebridgeapi dQw4w9WgXcQ kJQP7kiw5Fk --format json
```

## Languages

- `languages=["de", "en"]` (compatible API) or `language=["de", "en"]` / `"de, en"` (simple API): the first language the video has wins.
- Regional tracks are found for you: asking for `en` also finds `en-US` / `en-GB`, asking for `pt` finds `pt-BR`.
- Human-made captions are preferred over auto-generated ones in the same language.
- `YouTubeTranscriptApi.fetch()` raises `NoTranscriptFound` when none of your languages exist, like the original. The simple API returns the video's default transcript instead, with `requested_language_found = False`, unless you pass `fallback_to_default=False`.

## Pricing

You pay per transcript returned, through your Apify account: **$2 per 1,000 transcripts**. Videos without captions, private videos and bad links are free.

**Free to start:** Apify's free plan includes $5 a month, which covers your first 2,500 transcripts every month. Transcripts the drop-in gets straight from YouTube cost nothing at all.

Search is $1.50 per 1,000 results, comments $1 per 1,000, video details $1.50 per 1,000 videos, channel details $1 per 1,000 channels.

## FAQ

**Does it work on Vercel / AWS Lambda / Cloud Run?** Yes. When YouTube refuses your server's IP, the drop-in fetches through `api.apify.com` instead. `get_transcript()` and the other simple functions always go through Stonebridge, so YouTube never sees your IP.

**Do I need residential proxies?** No.

**Does it support auto-generated captions?** Yes. `is_auto_generated` (simple API) or `is_generated` (compatible API) tells you which kind you got.

**What about `list()` and `translate()` from youtube-transcript-api?** Not supported. Pass your preferred languages to `fetch()` instead.

**Dependencies?** One: `youtube-transcript-api`, for the drop-in's free first try. Python 3.9+.

**JavaScript / TypeScript?** `npm install stonebridgeapi`: a drop-in for the `youtube-transcript` package that works on Vercel, Lambda and edge runtimes. https://www.npmjs.com/package/stonebridgeapi

## Links

- Apify Actor: https://apify.com/stonebridgeapi/youtube-transcript-api
- Source: https://github.com/stonebridgeapi/stonebridgeapi
- Website: https://stonebridgeapi.com

MIT licensed. Not affiliated with YouTube or Google.
