# Stonebridge API: YouTube transcripts, search, comments, video and channel details that work from servers

**Fix for `RequestBlocked`, `IpBlocked`, `Sign in to confirm you're not a bot` and `HTTP Error 429` when fetching YouTube transcripts from AWS, Google Cloud, Azure, Vercel, Render, Railway, Fly.io, Heroku or GitHub Actions.**

| You use | Install | Change |
|---|---|---|
| Python `youtube-transcript-api` | `pip install stonebridgeapi` | `from stonebridgeapi import YouTubeTranscriptApi` |
| npm `youtube-transcript` | `npm install stonebridgeapi` | `import { YoutubeTranscript } from 'stonebridgeapi'` |
| `yt-dlp --write-subs` / any language | nothing | one HTTP request, see [REST API](#rest-api) |
| Claude, Cursor, VS Code (MCP) | nothing | `npx -y stonebridgeapi mcp`, see [MCP server](#use-as-an-mcp-server) |
| Dify | nothing | the [Stonebridge YouTube plugin](https://marketplace.dify.ai/plugin/stonebridgeapi/stonebridge_youtube) on the Dify Marketplace |
| n8n, Make, Zapier | nothing | the [Apify Actor](https://apify.com/stonebridgeapi/youtube-transcript-api) |
| RapidAPI | nothing | the [YouTube Transcript API listing](https://rapidapi.com/stonebridgeapi-stonebridgeapi-default/api/youtube-transcript-api30), one key for transcripts, search, comments, video and channel details |

## Why your transcript code works locally and fails in production

YouTube blocks most datacenter IP ranges from its watch page and player API. Libraries such as `youtube-transcript-api`, `youtube-transcript` and `yt-dlp` read captions through exactly those endpoints, so the same code that works on your laptop fails once it runs on a cloud server:

```
youtube_transcript_api._errors.RequestBlocked:
Could not retrieve a transcript for the video https://www.youtube.com/watch?v=dQw4w9WgXcQ! This is most likely caused by:

YouTube is blocking requests from your IP. This usually is due to one of the following reasons:
- You have done too many requests and your IP has been blocked by YouTube
- You are doing requests from an IP belonging to a cloud provider (like AWS, Google Cloud Platform, Azure, etc.). Unfortunately, most IPs from cloud providers are blocked by YouTube.
```

```
YoutubeTranscriptError: [YoutubeTranscript] 🚨 YouTube is receiving too many requests from this IP and now requires solving a captcha to continue
```

```
ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.
```

```
yt_dlp.utils.DownloadError: Unable to download video subtitles for 'en': HTTP Error 429: Too Many Requests
```

The usual workarounds are rotating residential proxies (billed per GB, and still blocked part of the time) or YouTube cookies (YouTube can ban the account). The official YouTube Data API v3 only lets you download captions for videos you own.

Stonebridge fetches the transcript on its own infrastructure and you call it over HTTPS. No YouTube login, no cookies, no proxies to set up.

Works from AWS, Google Cloud, Azure, Vercel, Render and any other host. **Same code, same output, no proxies, no cookies, no banned accounts.** Lookups that fail cost nothing.

## Python

```bash
pip install stonebridgeapi
export APIFY_TOKEN=apify_api_...   # free: https://console.apify.com/settings/integrations
```

```python
from stonebridgeapi import YouTubeTranscriptApi      # same interface as youtube-transcript-api

fetched = YouTubeTranscriptApi().fetch("dQw4w9WgXcQ", languages=["de", "en"])
for snippet in fetched:
    print(snippet.start, snippet.duration, snippet.text)
```

The drop-in asks YouTube directly first, which costs nothing, and only uses Stonebridge when YouTube refuses the request. So the same code runs free on your laptop and keeps working once you deploy.

Or the simple API:

```python
from stonebridgeapi import get_transcript
t = get_transcript("https://youtu.be/dQw4w9WgXcQ")
print(t.title, t.language, t.text)
```

More: [python/README.md](python/README.md)

## JavaScript / TypeScript

```bash
npm install stonebridgeapi
```

```ts
import { getTranscript } from 'stonebridgeapi';

const t = await getTranscript('https://youtu.be/dQw4w9WgXcQ', { language: ['de', 'en'] });
console.log(t.title, t.language, t.text);
```

Drop-in for the `youtube-transcript` package: `import { YoutubeTranscript } from 'stonebridgeapi'`. Like the Python one, it asks YouTube first for free and only uses Stonebridge when YouTube refuses. Works on Vercel, Netlify, Lambda, Cloud Run, Bun and Deno. More: [js/README.md](js/README.md)

## More YouTube data

Same token, same packages:

| Product | Python | JavaScript | Price |
|---|---|---|---|
| [Search + transcripts](https://apify.com/stonebridgeapi/youtube-search-scraper) | `search("n8n tutorial", 20)` | `searchVideos('n8n tutorial', { maxResults: 20 })` | $1.50 / 1,000 results |
| [Comments](https://apify.com/stonebridgeapi/youtube-comments-scraper) | `comments("dQw4w9WgXcQ", 500)` | `getComments('dQw4w9WgXcQ', { maxComments: 500 })` | $1 / 1,000 comments |
| [Video details](https://apify.com/stonebridgeapi/youtube-video-details-scraper) | `video_details(["@freecodecamp"])` | `getVideoDetails(['@freecodecamp'])` | $1.50 / 1,000 videos |
| [Channel details](https://apify.com/stonebridgeapi/youtube-channel-scraper) | `channels(["@mkbhd"], search_queries=["n8n tutorial"])` | `getChannels(['@mkbhd'], { searchQueries: ['n8n tutorial'] })` | $1 / 1,000 channels |
| [Channel transcripts](https://apify.com/stonebridgeapi/youtube-channel-transcripts) | `channel_transcripts("@freecodecamp", 10)` | `getChannelTranscripts('@freecodecamp', { maxVideos: 10 })` | $2 / 1,000 transcripts |

Channel links can be `https://www.youtube.com/@name` (add `/videos`, `/shorts` or `/streams` for one tab), `/channel/UC...` or a playlist link.

Channel details give exact total views and video count, join date, country, the About links and whether the channel has a business email. Subscribers are rounded the way YouTube shows them (`21.5M`), and the business email itself is never returned. Channels that are not found or terminated are free.

## REST API

Any language, one request:

```bash
curl -X POST "https://api.apify.com/v2/acts/stonebridgeapi~youtube-transcript-api/run-sync-get-dataset-items" \
  -H "Authorization: Bearer $APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"videos": ["https://www.youtube.com/watch?v=dQw4w9WgXcQ"], "language": "en"}'
```

Response (one object per video):

```json
[{
  "videoId": "dQw4w9WgXcQ",
  "status": "ok",
  "title": "Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)",
  "language": "en",
  "isAutoGenerated": false,
  "text": "[♪♪♪] ♪ We're no strangers to love ♪ ♪ You know the rules and so do I ♪ ...",
  "segments": [{ "start": 18.0, "end": 26.96, "text": "♪ We're no strangers to love ♪ ♪ You know the rules and so do I ♪" }]
}]
```

Input options: `videos` (URLs or IDs), `language` (`"en"`, `"pt-BR"` or `"de, en"`), `translateTo` (`"es"`: translated text and subtitles, no extra cost), `fallbackToDefault`, `preferManualCaptions`, `outputFormat` (`segments`, `srt`, `vtt`, `text`, `all`), `includeMetadata`, `includeChapters`.

## Jobs from company career sites

350,000+ open jobs at 16,000+ companies, read from the companies' own job boards on Greenhouse, Lever, Ashby, Recruitee, Personio, Teamtailor, Pinpoint and Gem. Refreshed three times a week.

```js
import { searchJobs, getHiringCompanies } from 'stonebridgeapi';

// Needs RAPIDAPI_KEY. 1,000 jobs a month are free: https://rapidapi.com/stonebridgeapi-stonebridgeapi-default/api/career-site-jobs-api6/pricing
const jobs = await searchJobs({ title: 'data engineer', location: 'Germany', days: 7, limit: 20 });
console.log(jobs[0].title, jobs[0].company, jobs[0].url);

const companies = await getHiringCompanies({ team: 'Sales', tool: 'Salesforce', location: 'United States', limit: 10 });
console.log(companies[0].company, companies[0].newJobs30d);
```

```python
from stonebridgeapi import search_jobs, hiring_companies

jobs = search_jobs("data engineer", location="Germany", days=7, limit=20)
companies = hiring_companies("Sales", tool="Salesforce", location="United States", limit=10)
```

One job is one credit and one company is five. Searches that find nothing cost nothing. Every filter: https://stonebridgeapi.com/jobs/

## Use as an MCP server

Give Claude, Cursor, VS Code or any MCP client YouTube tools that keep working where direct YouTube scraping gets blocked:

| Tool | What it does |
|---|---|
| `get_youtube_transcript` | One video's transcript, any language, text / segments / SRT / VTT, optional timestamps, free translation with `translate_to` |
| `get_youtube_transcripts` | Up to 50 transcripts per call |
| `search_youtube` | Search YouTube with date, length and sort filters, optionally with each video's transcript |
| `get_youtube_comments` | Comments and replies, top or newest, with likes, pins and hearts |
| `get_youtube_video_details` | Exact views and likes, comment count, date, length, description, subscribers; also for a whole channel |
| `get_youtube_channel_details` | Subscribers (rounded as YouTube shows them), exact total views and video count, join date, country, About links, business email yes/no; or find channels by keyword |
| `get_youtube_channel_transcripts` | Transcripts of a channel's or playlist's newest videos |
| `search_jobs` | Open jobs from 16,000+ company career sites by title, country, team, tool or pay, each linked to the company's own posting |
| `find_companies_hiring` | Companies hiring for a team, tool or country, with new jobs in 7 and 30 days and the tools their ads name |

Claude Desktop (`claude_desktop_config.json`) or Cursor (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "youtube-transcript": {
      "command": "npx",
      "args": ["-y", "stonebridgeapi", "mcp"],
      "env": { "APIFY_TOKEN": "apify_api_..." }
    }
  }
}
```

VS Code (`.vscode/mcp.json`): the same entry under `"servers"` instead of `"mcpServers"`.

Claude Code:

```bash
claude mcp add youtube-transcript -e APIFY_TOKEN=apify_api_... -- npx -y stonebridgeapi mcp
```

`npx -y -p stonebridgeapi stonebridgeapi-mcp` starts the same server. The YouTube tools use `APIFY_TOKEN`: get it at https://console.apify.com/settings/integrations. The two job tools use `RAPIDAPI_KEY`: subscribe to the [free plan](https://rapidapi.com/stonebridgeapi-stonebridgeapi-default/api/career-site-jobs-api6/pricing) (1,000 jobs a month) and add the key to the same `env` block. You only need the key for the tools you use.

No install at all: use the hosted Apify MCP server with the Actors as tools, `https://mcp.apify.com?tools=stonebridgeapi/youtube-transcript-api,stonebridgeapi/youtube-search-scraper,stonebridgeapi/youtube-comments-scraper,stonebridgeapi/youtube-video-details-scraper,stonebridgeapi/youtube-channel-scraper,stonebridgeapi/youtube-channel-transcripts` (sign in with Apify, or send `Authorization: Bearer <APIFY_TOKEN>`).

As an agent skill (Claude Code, Codex, Cursor and other agents that read `SKILL.md`), so the agent knows which Actor to call and what it costs:

```bash
npx skills add stonebridgeapi/stonebridgeapi
```

## No-code

**Dify:** install [Stonebridge YouTube](https://marketplace.dify.ai/plugin/stonebridgeapi/stonebridge_youtube) from the Dify Marketplace and paste your Apify token. Five tools: transcripts, search, comments, video details, channels.

**n8n / Make / Zapier:** use the Apify integration and pick `stonebridgeapi/youtube-transcript-api` (or `youtube-search-scraper`, `youtube-comments-scraper`, `youtube-video-details-scraper`, `youtube-channel-scraper`, `youtube-channel-transcripts`).

## Pricing

**$2 per 1,000 transcripts**, billed through your Apify account. Videos without captions, private videos and invalid links are free. No subscription.

**Free to start:** Apify's free plan includes $5 a month, which covers your first 2,500 transcripts every month.

**On RapidAPI:** the same data as a plain REST API with your RapidAPI key, on [monthly plans](https://rapidapi.com/stonebridgeapi-stonebridgeapi-default/api/youtube-transcript-api30/pricing): 100 requests a month free, 10,000 for $9.99, 50,000 for $29.99.

```bash
curl "https://youtube-transcript-api30.p.rapidapi.com/v1/transcript?video=dQw4w9WgXcQ&format=text" \
  -H "x-rapidapi-key: $RAPIDAPI_KEY" \
  -H "x-rapidapi-host: youtube-transcript-api30.p.rapidapi.com"
```

Endpoints: `/v1/transcript`, `/v1/transcripts` (POST, batches), `/v1/search`, `/v1/comments`, `/v1/video`, `/v1/channel`.

## FAQ

**Do I still need proxies?** No.

**Does it return auto-generated captions?** Yes, and it tells you which kind you got (`isAutoGenerated`).

**Which languages?** Any language the video has. Ask for a preference list (`["de", "en"]`); regional variants such as `en-US` and `pt-BR` are matched for you.

**Is there a length limit?** No. Full podcasts, lectures and multi-hour livestream replays come back whole, at the same price.

**Translated subtitles?** Yes, at no extra cost: `stonebridgeapi VIDEO_URL --translate ja --format srt`. Captions the video already has in that language are used first; otherwise it is machine translation with the original timings.

**Chapters and subtitles?** Chapters with start times are included; SRT and WebVTT files are generated with readable line lengths.

---

MIT licensed client libraries. Not affiliated with YouTube or Google.
