# stonebridgeapi: YouTube transcripts that work from servers

<!-- mcp-name: io.github.stonebridgeapi/youtube-transcript -->

Get the transcript of any YouTube video from **AWS, Google Cloud, Azure, Vercel, Render, Railway, Fly.io, Heroku, DigitalOcean or GitHub Actions**, where `youtube-transcript-api` and `yt-dlp` get blocked.

```bash
pip install stonebridgeapi
```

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

YouTube blocks the watch page and player API for most datacenter IP addresses. Your code works on your laptop, then fails in production. `stonebridgeapi` sends the request through the Stonebridge transcript API instead, which reads transcripts the same way the "Show transcript" button on youtube.com does. No proxies, no cookies, no YouTube login and no Google API key.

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

Accepted inputs: 11-character video IDs, `youtube.com/watch?v=`, `youtu.be/`, `/shorts/`, `/live/`, `/embed/` and `m.youtube.com` links.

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

**Free to start:** Apify's free plan includes $5 a month, which covers your first 2,500 transcripts every month.

## FAQ

**Does it work on Vercel / AWS Lambda / Cloud Run?** Yes. Your server only talks to `api.apify.com` over HTTPS; YouTube never sees your IP.

**Do I need residential proxies?** No.

**Does it support auto-generated captions?** Yes. `is_auto_generated` (simple API) or `is_generated` (compatible API) tells you which kind you got.

**What about `list()` and `translate()` from youtube-transcript-api?** Not supported. Pass your preferred languages to `fetch()` instead.

**Dependencies?** None. Standard library only, Python 3.9+.

**JavaScript / TypeScript?** Use the same API from Node, Next.js or Vercel: https://apify.com/stonebridgeapi/youtube-transcript-api

## Links

- Apify Actor: https://apify.com/stonebridgeapi/youtube-transcript-api
- Source: https://github.com/stonebridgeapi/stonebridgeapi
- Website: https://stonebridgeapi.com

MIT licensed. Not affiliated with YouTube or Google.
