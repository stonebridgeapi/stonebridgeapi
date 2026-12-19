# Installing the Stonebridge MCP server

Seven YouTube tools for any MCP client: `get_youtube_transcript`, `get_youtube_transcripts`, `search_youtube`, `get_youtube_comments`, `get_youtube_video_details`, `get_youtube_channel_details`, `get_youtube_channel_transcripts`. They keep working from servers and cloud IPs, where fetching youtube.com directly gets blocked.

Two job tools: `search_jobs` (open jobs from 16,000+ company career sites) and `find_companies_hiring` (which companies are hiring for a team, tool or country).

## Requirements

- Node.js 18 or newer (`npx` must be on the PATH).
- For the YouTube tools: an Apify API token, `APIFY_TOKEN`. Ask the user for it; a free account works: https://console.apify.com/settings/integrations. Never invent one.
- For the job tools: a RapidAPI key, `RAPIDAPI_KEY`, subscribed to the free plan at https://rapidapi.com/stonebridgeapi-stonebridgeapi-default/api/career-site-jobs-api6/pricing. Ask the user for it. Leave out whichever key the user does not need.

## Config

Add this entry to the client's MCP settings (Cline: `cline_mcp_settings.json`; Claude Desktop: `claude_desktop_config.json`; Cursor: `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "youtube": {
      "command": "npx",
      "args": ["-y", "stonebridgeapi", "mcp"],
      "env": { "APIFY_TOKEN": "<the user's Apify token>" }
    }
  }
}
```

VS Code (`.vscode/mcp.json`): the same entry under `"servers"`.

Claude Code: `claude mcp add youtube -e APIFY_TOKEN=<token> -- npx -y stonebridgeapi mcp`

## Check it works

Call `get_youtube_transcript` with `{"video": "dQw4w9WgXcQ"}`. It returns the title, channel, language and the transcript text. For the job tools, call `search_jobs` with `{"title": "data engineer", "max_results": 1}`. If a key is missing or wrong, the tool answers with an error that says where to get one.

## Cost

Billed per result on the user's Apify account: transcripts $2 per 1,000, search $1.50 per 1,000 results, comments $1 per 1,000, video details $1.50 per 1,000 videos, channel details $1 per 1,000 channels. Apify's free plan includes $5 of usage every month.

Jobs are billed on the user's RapidAPI plan: 1,000 credits a month free, then $15 for 15,000. One job is one credit, one company is five.
