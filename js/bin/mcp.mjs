#!/usr/bin/env node
// Stonebridge MCP server: YouTube transcripts, search, comments, video and channel details, plus jobs from company career sites,
// as MCP tools over stdio. No dependencies.
//   npx -y stonebridgeapi mcp          (or: npx -y -p stonebridgeapi stonebridgeapi-mcp)
// YouTube tools need APIFY_TOKEN in the environment, job tools need RAPIDAPI_KEY. Protocol: newline-delimited JSON-RPC 2.0 on stdin/stdout.
// Only protocol messages go to stdout; logs go to stderr.
import {
  getTranscripts, searchVideos, getComments, getVideoDetails, getChannels, getChannelTranscripts,
  searchJobs, getHiringCompanies, AuthenticationError, StonebridgeError, VERSION,
} from '../dist/index.mjs';

// Anything that calls console.log must not corrupt the protocol stream.
console.log = console.info = console.debug = console.error;

const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
const DEFAULT_PROTOCOL = '2025-06-18';
const MAX_BATCH = 50;
const MAX_SEARCH = 50;
const MAX_COMMENTS = 500;
const MAX_CHANNEL = 25;
const MAX_LATEST = 30;
const MAX_JOBS = 50;
const MAX_COMPANIES = 25;
// Multi-video answers share one budget so they stay under MCP clients' output limits
// (Claude Code's default is 25,000 tokens). One video on its own is never cut.
const OUTPUT_BUDGET = 64_000;
const perVideo = (n, floor = 3_000) => (n <= 1 ? Infinity : Math.max(floor, Math.floor(OUTPUT_BUDGET / n)));
const FORMATS = ['text', 'segments', 'srt', 'vtt'];
const TOKEN_ENV_VARS = ['STONEBRIDGE_API_TOKEN', 'APIFY_TOKEN', 'APIFY_API_TOKEN'];
const TOKEN_HELP =
  'APIFY_TOKEN is not set. Get a free Apify API token at https://console.apify.com/settings/integrations ' +
  'and add it to the "env" block of this MCP server in your client config, e.g. "env": { "APIFY_TOKEN": "apify_api_..." }, then restart the client.';

const COMMON_PROPS = {
  language: {
    type: 'string',
    description: 'Preferred transcript language code, or a comma-separated preference list such as "de, en". ' +
      'Regional tracks (en-US, pt-BR) are matched automatically. Omit to get the video\'s default transcript. ' +
      'If none of the requested languages exist, the default transcript is returned and labelled as such.',
  },
  format: {
    type: 'string', enum: FORMATS, default: 'text',
    description: '"text" = plain transcript (best for reading, summarizing, quoting). "segments" = JSON list of ' +
      '{start, end, text} in seconds. "srt" / "vtt" = subtitle files.',
  },
  include_timestamps: {
    type: 'boolean', default: false,
    description: 'Only for format "text": prefix each line with its [m:ss] start time. Useful for citing or linking to moments in the video.',
  },
};

const TRANSLATE_PROP = {
  translate_to: {
    type: 'string',
    description: 'Translate the transcript into this language, e.g. "es", "hi", "pt" or "zh-Hant", with the original timings, at no extra cost. ' +
      'Captions the video already has in that language are used first. Omit it when you only need to read or summarize the video: ' +
      'you can read the original yourself. Use it for translated subtitles (with format "srt" or "vtt") or a translated text to save or share.',
  },
};

const JOB_FILTERS = {
  team: {
    type: 'string',
    description: 'Teams, separated by commas, from: Sales, Marketing, Customer Support, Engineering, Data & AI, Product, Design, Security, Finance & Legal, People, Operations, Consulting & Strategy, Healthcare, Retail & Hospitality, Education, Trades & Field, Other.',
  },
  tool: { type: 'string', description: 'Software named in the job ad, separated by commas; any one of them matches. E.g. "Salesforce, HubSpot".' },
  ats: { type: 'string', description: 'Only these job platforms, separated by commas: greenhouse, lever, ashby, recruitee, personio, teamtailor, pinpoint, gem.' },
};

const TOOLS = [
  {
    name: 'get_youtube_transcript',
    title: 'Get YouTube transcript',
    description:
      'Get the transcript (captions/subtitles) of a YouTube video, with its title, channel and language. ' +
      'Works for regular videos, Shorts and live replays, in any language the video has, including auto-generated captions. ' +
      'Use this instead of fetching youtube.com yourself: it works from servers and cloud IPs where direct YouTube scraping ' +
      'is blocked ("Sign in to confirm you\'re not a bot", HTTP 429, RequestBlocked), with no proxies, cookies or Google API key. ' +
      'Long videos (3+ hours) come back complete. Can translate it or make translated subtitles (translate_to). Use it to summarize, quote, search or answer questions about a video.',
    inputSchema: {
      type: 'object',
      properties: {
        video: { type: 'string', description: 'YouTube URL (watch, youtu.be, shorts, live, embed) or 11-character video ID.' },
        ...COMMON_PROPS, ...TRANSLATE_PROP,
      },
      required: ['video'],
    },
    annotations: { title: 'Get YouTube transcript', readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'get_youtube_transcripts',
    title: 'Get many YouTube transcripts',
    description:
      `Get transcripts for up to ${MAX_BATCH} YouTube videos in one call (faster than calling get_youtube_transcript repeatedly). ` +
      'Returns one short block per video: title, channel, language and transcript, or the reason it failed (no captions, bad link). ' +
      'Works from servers and cloud IPs where direct YouTube scraping is blocked. One failed video does not fail the batch.',
    inputSchema: {
      type: 'object',
      properties: {
        videos: {
          type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_BATCH,
          description: `YouTube URLs or 11-character video IDs (1 to ${MAX_BATCH}).`,
        },
        ...COMMON_PROPS, ...TRANSLATE_PROP,
      },
      required: ['videos'],
    },
    annotations: { title: 'Get many YouTube transcripts', readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'search_youtube',
    title: 'Search YouTube',
    description:
      'Search YouTube like the search box and get the videos back: title, channel, views, length, upload time and link. ' +
      'Filters for upload date, length and sort by most viewed. Set include_transcripts to also get what each video says, ' +
      'so one call goes from a topic to the content of the top videos. Works where scraping youtube.com is blocked.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to search for, as you would type it on YouTube.' },
        max_results: { type: 'integer', minimum: 1, maximum: MAX_SEARCH, default: 10, description: `How many videos to return (1 to ${MAX_SEARCH}).` },
        sort_by: { type: 'string', enum: ['relevance', 'views'], default: 'relevance' },
        upload_date: { type: 'string', enum: ['any', 'hour', 'today', 'week', 'month', 'year'], default: 'any', description: 'Only videos uploaded in this period. Use this to get recent videos.' },
        duration: { type: 'string', enum: ['any', 'short', 'medium', 'long'], default: 'any', description: 'short = under 4 minutes, medium = 4 to 20, long = over 20.' },
        include_shorts: { type: 'boolean', default: true },
        include_transcripts: { type: 'boolean', default: false, description: 'Also return the transcript of each video (long ones are shortened so the whole answer fits).' },
        transcript_language: { type: 'string', description: 'Preferred transcript language, e.g. "en" or "de, en".' },
      },
      required: ['query'],
    },
    annotations: { title: 'Search YouTube', readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'get_youtube_comments',
    title: 'Get YouTube comments',
    description:
      'Get the comments on a YouTube video: text, author, likes, reply count, posted time, and whether the creator pinned or hearted it. ' +
      'Top comments or newest first, optionally with replies. Use it to see what viewers think, find questions and complaints, or gauge sentiment.',
    inputSchema: {
      type: 'object',
      properties: {
        video: { type: 'string', description: 'YouTube URL or 11-character video ID.' },
        max_comments: { type: 'integer', minimum: 1, maximum: MAX_COMMENTS, default: 100, description: `How many comments, replies included (1 to ${MAX_COMMENTS}).` },
        sort_by: { type: 'string', enum: ['top', 'newest'], default: 'top' },
        include_replies: { type: 'boolean', default: false },
      },
      required: ['video'],
    },
    annotations: { title: 'Get YouTube comments', readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'get_youtube_video_details',
    title: 'Get YouTube video details',
    description:
      'Get details of YouTube videos: exact views and likes, comment count, publish date, length, full description, hashtags, ' +
      'channel and its subscribers. Accepts video links, or a channel or playlist link to get its newest videos. ' +
      'Use it to compare videos, check how a video or channel is doing, or read a full description.',
    inputSchema: {
      type: 'object',
      properties: {
        videos: {
          type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_BATCH,
          description: 'Video URLs or IDs, channel links (https://www.youtube.com/@name, add /videos or /shorts) or playlist links.',
        },
        max_videos_per_channel: { type: 'integer', minimum: 1, maximum: MAX_BATCH, default: 10, description: 'For channel and playlist links: how many of the newest videos to take.' },
      },
      required: ['videos'],
    },
    annotations: { title: 'Get YouTube video details', readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'get_youtube_channel_details',
    title: 'Get YouTube channel details',
    description:
      'Get details of YouTube channels: subscribers, exact total views and video count, join date, country, verified badge, ' +
      'description, the links from the About section, and whether the channel has a business email (the email itself is never shown). ' +
      'Subscribers are rounded the way YouTube shows them. Accepts channel links, @handles, channel IDs or video links, ' +
      'or a search_query to find channels on a topic. Optionally adds each channel\'s newest videos. ' +
      'Use it to size up a creator, compare channels or build a list of channels in a niche.',
    inputSchema: {
      type: 'object',
      properties: {
        channels: {
          type: 'array', items: { type: 'string' }, maxItems: MAX_BATCH,
          description: `Channel links (https://www.youtube.com/@name, /channel/UC...), @handles, channel IDs, or video links to get the video's channel (up to ${MAX_BATCH}).`,
        },
        search_query: { type: 'string', description: 'Find channels by keyword instead of (or as well as) naming them, like YouTube search with the Channels filter.' },
        max_channels: { type: 'integer', minimum: 1, maximum: MAX_BATCH, default: 10, description: `For search_query: how many channels to return (1 to ${MAX_BATCH}).` },
        include_latest_videos: { type: 'boolean', default: false, description: 'Also list each channel\'s newest uploads with views, upload time and length.' },
        max_latest_videos: { type: 'integer', minimum: 1, maximum: MAX_LATEST, default: 5, description: `How many newest uploads per channel (1 to ${MAX_LATEST}).` },
      },
    },
    annotations: { title: 'Get YouTube channel details', readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'get_youtube_channel_transcripts',
    title: 'Get transcripts from a YouTube channel',
    description:
      'Get the transcripts of the newest videos on a YouTube channel or playlist in one call. ' +
      'Use it to learn what a creator, course or podcast covers, or to research a channel without listing its videos first.',
    inputSchema: {
      type: 'object',
      properties: {
        channel: { type: 'string', description: 'Channel link (https://www.youtube.com/@name; add /videos, /shorts or /streams for one tab) or playlist link.' },
        max_videos: { type: 'integer', minimum: 1, maximum: MAX_CHANNEL, default: 5, description: `How many of the newest videos (1 to ${MAX_CHANNEL}).` },
        ...COMMON_PROPS,
      },
      required: ['channel'],
    },
    annotations: { title: 'Get transcripts from a YouTube channel', readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'search_jobs',
    title: 'Search jobs',
    description:
      'Search 350,000+ open jobs at 16,000+ companies, read from the companies\' own career sites (Greenhouse, Lever, Ashby, Recruitee, ' +
      'Personio, Teamtailor, Pinpoint, Gem). Newest first, with location, pay when the company publishes it, the tools the ad names, ' +
      'and a link to the company\'s own posting. Use it to find jobs by title, country, team, tool or company. ' +
      'For one row per company instead, use find_companies_hiring.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Words in the job title, separated by commas; any one of them matches. E.g. "data engineer, analytics engineer".' },
        exclude: { type: 'string', description: 'Leave out titles with these words, separated by commas.' },
        location: { type: 'string', description: 'Countries or cities, separated by commas. Write countries in full, e.g. "United States".' },
        ...JOB_FILTERS,
        company: { type: 'string', description: 'Only these companies, separated by commas.' },
        days: { type: 'integer', minimum: 1, maximum: 365, description: 'Only jobs posted in the last N days.' },
        remote_only: { type: 'boolean', default: false },
        with_salary_only: { type: 'boolean', default: false, description: 'Only jobs where the company published the pay.' },
        max_per_company: { type: 'integer', minimum: 1, maximum: 1000, description: 'At most this many jobs from one company, for a wider mix.' },
        include_descriptions: { type: 'boolean', default: false, description: 'Also return each job\'s full ad (long ones are shortened so the whole answer fits).' },
        max_results: { type: 'integer', minimum: 1, maximum: MAX_JOBS, default: 10, description: `How many jobs to return (1 to ${MAX_JOBS}). Each uses one credit.` },
        offset: { type: 'integer', minimum: 0, default: 0, description: 'Skip this many, to get the next page.' },
      },
    },
    annotations: { title: 'Search jobs', readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'find_companies_hiring',
    title: 'Find companies hiring',
    description:
      'Find companies that are hiring for a team, role, tool or country right now, one block per company: matching jobs with links, ' +
      'all open jobs, new jobs in 7 and 30 days, which teams are growing, and the software named in its job ads. ' +
      'Use it for sales prospecting, market research, or to see who is growing a team. Counts come from 16,000+ companies\' own career sites.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Words in the job title, separated by commas, e.g. "SDR, RevOps".' },
        ...JOB_FILTERS,
        location: { type: 'string', description: 'Countries or cities, separated by commas. Write countries in full, e.g. "Germany".' },
        days: { type: 'integer', minimum: 1, maximum: 365, default: 30, description: 'Count jobs posted in the last N days.' },
        min_jobs: { type: 'integer', minimum: 1, default: 1, description: 'Only companies with at least this many matching jobs.' },
        max_results: { type: 'integer', minimum: 1, maximum: MAX_COMPANIES, default: 10, description: `How many companies to return (1 to ${MAX_COMPANIES}). Each uses five credits.` },
        offset: { type: 'integer', minimum: 0, default: 0, description: 'Skip this many, to get the next page.' },
      },
    },
    annotations: { title: 'Find companies hiring', readOnlyHint: true, openWorldHint: true },
  },
];

// ---------- formatting ----------

function clock(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function body(r, format, timestamps) {
  if (format === 'srt') return r.srt ?? '';
  if (format === 'vtt') return r.vtt ?? '';
  if (format === 'segments') {
    return JSON.stringify((r.segments ?? []).map((s) => ({ start: s.start, end: s.end, text: s.text })));
  }
  if (timestamps && Array.isArray(r.segments) && r.segments.length) {
    return r.segments.map((s) => `[${clock(s.start)}] ${s.text}`).join('\n');
  }
  return r.text ?? (r.segments ?? []).map((s) => s.text).join(' ');
}

function header(r) {
  const lines = [];
  if (r.title) lines.push(`Title: ${r.title}`);
  if (r.channelName) lines.push(`Channel: ${r.channelName}`);
  if (r.language) {
    let lang = `Language: ${r.language}${r.isAutoGenerated ? ' (auto-generated)' : ''}`;
    if (r.requestedLanguage && r.requestedLanguageFound === false) lang += ` (requested "${r.requestedLanguage}" not available; this is the video's default)`;
    lines.push(lang);
    if (r.translationStatus === 'translated') lines.push(`Translation: machine translated from ${r.originalLanguage ?? 'the original'}`);
    if (r.translationStatus === 'failed') lines.push(`Translation: FAILED, this is the original transcript (${r.translationError ?? 'try again'})`);
  }
  if (r.videoId) lines.push(`Video: https://www.youtube.com/watch?v=${r.videoId}`);
  if (r.durationSeconds) lines.push(`Duration: ${clock(r.durationSeconds)}`);
  return lines.join('\n');
}

function failure(r) {
  const what = r.videoId ?? r.input;
  if (r.status === 'invalid_input') return `${what}: not a valid YouTube URL or video ID, or the video is unavailable.`;
  if (r.status === 'no_transcript') {
    let msg = `${what}: no transcript available`;
    if (r.requestedLanguage) msg += ` in "${r.requestedLanguage}"`;
    if (r.availableDefaultLanguage) msg += ` (the video has "${r.availableDefaultLanguage}"; try that language or omit language)`;
    else if (!r.requestedLanguage) msg += ' (captions are turned off or the video has none)';
    return msg + '.';
  }
  return `${what}: ${r.error ?? 'could not get the transcript'}.`;
}

// ---------- tools ----------

const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

function hasToken() {
  return TOKEN_ENV_VARS.some((k) => process.env[k] && String(process.env[k]).trim());
}

function readCommon(args) {
  const format = args.format ?? 'text';
  if (!FORMATS.includes(format)) throw new Error(`format must be one of: ${FORMATS.join(', ')}.`);
  if (args.language != null && typeof args.language !== 'string' && !Array.isArray(args.language)) throw new Error('language must be a string such as "en" or "de, en".');
  if (args.translate_to != null && typeof args.translate_to !== 'string') throw new Error('translate_to must be a language code such as "es".');
  const timestamps = args.include_timestamps === true || args.include_timestamps === 'true';
  // Ask the API only for what we print, to keep responses small.
  const outputFormat = format === 'text' ? (timestamps ? 'segments' : 'text') : format;
  return { format, timestamps, options: { language: args.language || undefined, translateTo: args.translate_to?.trim() || undefined, outputFormat, includeChapters: false } };
}

async function fetchResults(videos, options) {
  if (!hasToken()) return { error: text(TOKEN_HELP, true) };
  try {
    return { results: await getTranscripts(videos, options) };
  } catch (e) {
    if (e instanceof AuthenticationError) return { error: text(`${e.message} Put the token in the "env" block of this MCP server's config.`, true) };
    if (e instanceof StonebridgeError) return { error: text(e.message, true) };
    throw e;
  }
}

async function getOne(args) {
  const video = typeof args.video === 'string' ? args.video.trim() : '';
  if (!video) return text('Missing "video": pass a YouTube URL or an 11-character video ID.', true);
  const { format, timestamps, options } = readCommon(args);
  const { results, error } = await fetchResults([video], options);
  if (error) return error;
  const r = results[0];
  if (r.status !== 'ok') return text(failure(r), true);
  return text(`${header(r)}\n\n${body(r, format, timestamps)}`);
}

async function getMany(args) {
  const videos = Array.isArray(args.videos) ? args.videos.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()) : [];
  if (!videos.length) return text('Missing "videos": pass a list of YouTube URLs or video IDs.', true);
  if (videos.length > MAX_BATCH) return text(`Too many videos (${videos.length}). Send at most ${MAX_BATCH} per call.`, true);
  const { format, timestamps, options } = readCommon(args);
  const { results, error } = await fetchResults(videos, options);
  if (error) return error;
  const ok = results.filter((r) => r.status === 'ok').length;
  const max = perVideo(ok);
  const blocks = results.map((r, i) =>
    r.status === 'ok'
      ? `## ${i + 1}. ${r.title ?? r.videoId}\n${header(r)}\n\n${cut(body(r, format, timestamps), max)}`
      : `## ${i + 1}. FAILED\n${failure(r)}`);
  return text([`${ok} of ${results.length} transcripts returned.`, ...blocks].join('\n\n'), ok === 0);
}

// ---------- search, comments, details, channel ----------

const num = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : null);
const clampInt = (v, lo, hi, dflt) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const cut = (t, max) => (t && t.length > max ? `${t.slice(0, max)}\n[cut at ${num(max)} characters to fit; call get_youtube_transcript on this video for the full text]` : t ?? '');

async function guarded(fn) {
  if (!hasToken()) return { error: text(TOKEN_HELP, true) };
  try {
    return { results: await fn() };
  } catch (e) {
    if (e instanceof AuthenticationError) return { error: text(`${e.message} Put the token in the "env" block of this MCP server's config.`, true) };
    if (e instanceof StonebridgeError) return { error: text(e.message, true) };
    throw e;
  }
}

async function searchTool(args) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) return text('Missing "query": what to search YouTube for.', true);
  const withTx = args.include_transcripts === true || args.include_transcripts === 'true';
  const { results, error } = await guarded(() => searchVideos(query, {
    maxResults: clampInt(args.max_results, 1, MAX_SEARCH, 10),
    sortBy: args.sort_by, uploadDate: args.upload_date, duration: args.duration,
    includeShorts: args.include_shorts === false || args.include_shorts === 'false' ? false : undefined,
    includeTranscripts: withTx || undefined, transcriptLanguage: args.transcript_language || undefined,
  }));
  if (error) return error;
  const rows = results.filter((r) => r.videoId);
  if (!rows.length) return text(`No videos found for "${query}".`);
  const max = perVideo(rows.filter((r) => r.transcriptStatus === 'ok').length, 2_000);
  const blocks = rows.map((r, i) => {
    const meta = [r.channelName, r.viewCountText ?? (num(r.viewCount) && `${num(r.viewCount)} views`), r.durationText, r.publishedTimeText,
      r.isShort ? 'Short' : null, r.isLive ? 'LIVE' : null].filter(Boolean).join(' · ');
    let b = `${i + 1}. ${r.title}\n   ${meta}\n   ${r.url}`;
    if (r.descriptionSnippet) b += `\n   ${r.descriptionSnippet}`;
    if (withTx) {
      b += r.transcriptStatus === 'ok'
        ? `\n   Transcript (${r.transcriptLanguage ?? '?'}${r.isAutoGenerated ? ', auto-generated' : ''}):\n${cut(r.transcript, max)}`
        : `\n   Transcript: none (${r.transcriptStatus ?? 'not available'})`;
    }
    return b;
  });
  const total = rows[0]?.estimatedTotalResults ? ` (about ${num(rows[0].estimatedTotalResults)} on YouTube)` : '';
  return text([`${rows.length} videos for "${query}"${total}:`, ...blocks].join('\n\n'));
}

async function commentsTool(args) {
  const video = typeof args.video === 'string' ? args.video.trim() : '';
  if (!video) return text('Missing "video": pass a YouTube URL or an 11-character video ID.', true);
  const { results, error } = await guarded(() => getComments([video], {
    maxComments: clampInt(args.max_comments, 1, MAX_COMMENTS, 100), sortBy: args.sort_by,
    includeReplies: args.include_replies === true || args.include_replies === 'true' || undefined,
  }));
  if (error) return error;
  const failed = results.find((r) => r.error && !r.commentId);
  const rows = results.filter((r) => r.commentId);
  if (!rows.length) return text(failed ? `${video}: ${failed.error}` : `${video}: no comments.`, !!failed);
  const lines = rows.map((c) => {
    const tags = [c.isPinned ? 'pinned' : null, c.isHearted ? 'hearted by creator' : null, c.authorIsChannelOwner ? 'creator' : null].filter(Boolean);
    const meta = [`${num(c.likeCount) ?? 0} likes`, c.replyCount ? `${num(c.replyCount)} replies` : null, c.publishedTimeText].filter(Boolean).join(', ');
    return `${c.isReply ? '    reply: ' : '- '}${c.author} (${meta})${tags.length ? ` [${tags.join(', ')}]` : ''}: ${String(c.text ?? '').replace(/\s*\n\s*/g, ' / ')}`;
  });
  return text([`${rows.length} comments on https://www.youtube.com/watch?v=${rows[0].videoId}:`, lines.join('\n')].join('\n\n'));
}

function detailsBlock(r) {
  if (r.status !== 'ok') return `${r.input ?? r.videoId}: ${r.status}${r.error ? ` (${r.error})` : ''}`;
  const lines = [`Title: ${r.title}`];
  let ch = `Channel: ${r.channelName ?? '?'}`;
  if (r.channelSubscriberCountText) ch += ` (${r.channelSubscriberCountText})`;
  if (Array.isArray(r.collaborators) && r.collaborators.length) ch += `; collab with ${r.collaborators.map((c) => c.channelName).join(', ')}`;
  lines.push(ch);
  const stats = [r.viewCount != null ? `${num(r.viewCount)} views` : null, r.likeCount != null ? `${num(r.likeCount)} likes` : null,
    r.commentCountText ? `${r.commentCountText} comments` : null].filter(Boolean).join(', ');
  if (stats) lines.push(`Stats: ${stats}`);
  if (r.publishDate || r.publishDateText) lines.push(`Published: ${r.publishDate ?? r.publishDateText}`);
  if (r.durationText) lines.push(`Length: ${r.durationText}`);
  if (r.isLiveNow) lines.push('Live now');
  if (r.hashtags?.length) lines.push(`Hashtags: ${r.hashtags.join(' ')}`);
  lines.push(`Link: ${r.url}`);
  if (r.description) lines.push(`Description:\n${cut(r.description, 3000).replace(/use get_youtube_transcript for the full text/, 'description shortened')}`);
  return lines.join('\n');
}

async function detailsTool(args) {
  const videos = Array.isArray(args.videos) ? args.videos.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()) : [];
  if (!videos.length) return text('Missing "videos": pass YouTube video, channel or playlist links.', true);
  if (videos.length > MAX_BATCH) return text(`Too many links (${videos.length}). Send at most ${MAX_BATCH} per call.`, true);
  const { results, error } = await guarded(() => getVideoDetails(videos, { maxVideosPerSource: clampInt(args.max_videos_per_channel, 1, MAX_BATCH, 10) }));
  if (error) return error;
  if (!results.length) return text('No videos found for those links.', true);
  const ok = results.filter((r) => r.status === 'ok').length;
  return text([`${ok} of ${results.length} videos found.`, ...results.map((r, i) => `## ${i + 1}.\n${detailsBlock(r)}`)].join('\n\n'), ok === 0);
}

function channelBlock(r) {
  if (r.status !== 'ok') return `${r.foundBy ?? r.url ?? r.channelId}: ${r.status}${r.error ? ` (${r.error})` : ''}`;
  const lines = [`Channel: ${r.title ?? '?'}${r.handle ? ` (${r.handle})` : ''}${r.isVerified ? ', verified' : ''}`];
  lines.push(`Subscribers: ${r.subscriberCountText ?? (r.subscriberCount == null ? 'hidden' : num(r.subscriberCount))}` +
    (r.subscriberCount != null ? ' (rounded by YouTube)' : ''));
  const stats = [r.videoCount != null ? `${num(r.videoCount)} videos` : null, r.viewCount != null ? `${num(r.viewCount)} total views` : null].filter(Boolean).join(', ');
  if (stats) lines.push(`Stats: ${stats}`);
  if (r.joinedDate || r.joinedDateText) lines.push(`Joined: ${r.joinedDate ?? r.joinedDateText}`);
  if (r.country) lines.push(`Country: ${r.country}`);
  lines.push(`Business email: ${r.hasBusinessEmail ? 'yes (not shown; contact them through YouTube)' : 'no'}`);
  if (r.links?.length) lines.push(`Links: ${r.links.map((l) => (l.title ? `${l.title} ${l.url}` : l.url)).join(', ')}`);
  if (r.source === 'search') lines.push(`Found by: "${r.foundBy}" (rank ${r.searchRank})`);
  lines.push(`Link: ${r.url}`);
  if (r.description) lines.push(`Description:\n${cut(r.description, 1500).replace(/call get_youtube_transcript on this video for the full text/, 'description shortened')}`);
  if (Array.isArray(r.latestVideos) && r.latestVideos.length) {
    lines.push('Newest videos:');
    for (const v of r.latestVideos) {
      lines.push(`  - ${[v.title, v.viewCountText, v.publishedTimeText, v.durationText].filter(Boolean).join(' · ')}\n    ${v.url}`);
    }
  }
  return lines.join('\n');
}

async function channelDetailsTool(args) {
  const channels = Array.isArray(args.channels) ? args.channels.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()) : [];
  const query = typeof args.search_query === 'string' ? args.search_query.trim() : '';
  if (!channels.length && !query) return text('Missing "channels" or "search_query": pass YouTube channel links or @handles, or a keyword to find channels.', true);
  if (channels.length > MAX_BATCH) return text(`Too many channels (${channels.length}). Send at most ${MAX_BATCH} per call.`, true);
  const withVideos = args.include_latest_videos === true || args.include_latest_videos === 'true';
  const { results, error } = await guarded(() => getChannels(channels, {
    searchQueries: query || undefined, maxChannelsPerQuery: query ? clampInt(args.max_channels, 1, MAX_BATCH, 10) : undefined,
    includeLatestVideos: withVideos || undefined, maxLatestVideos: withVideos ? clampInt(args.max_latest_videos, 1, MAX_LATEST, 5) : undefined,
  }));
  if (error) return error;
  if (!results.length) return text(query && !channels.length ? `No channels found for "${query}".` : 'No channels found for those links.', true);
  const ok = results.filter((r) => r.status === 'ok').length;
  return text([`${ok} of ${results.length} channels found.`, ...results.map((r, i) => `## ${i + 1}.\n${channelBlock(r)}`)].join('\n\n'), ok === 0);
}

async function channelTool(args) {
  const channel = typeof args.channel === 'string' ? args.channel.trim() : '';
  if (!channel) return text('Missing "channel": pass a YouTube channel or playlist link.', true);
  const { format, timestamps, options } = readCommon(args);
  const { results, error } = await guarded(() => getChannelTranscripts([channel], {
    maxVideos: clampInt(args.max_videos, 1, MAX_CHANNEL, 5), language: options.language,
    outputFormat: options.outputFormat, includeChapters: false,
  }));
  if (error) return error;
  if (!results.length) return text(`${channel}: no videos found.`, true);
  const ok = results.filter((r) => r.status === 'ok').length;
  const max = perVideo(ok);
  const blocks = results.map((r, i) =>
    r.status === 'ok'
      ? `## ${i + 1}. ${r.title ?? r.videoId}\n${header(r)}\n\n${cut(body(r, format, timestamps), max)}`
      : `## ${i + 1}. ${r.title ?? r.videoId ?? r.input}: no transcript\n${failure(r)}`);
  return text([`${ok} of ${results.length} videos from ${channel} have transcripts.`, ...blocks].join('\n\n'), ok === 0);
}

// ---------- jobs ----------

const yes = (v) => v === true || v === 'true';
const words = (v) => (typeof v === 'string' || Array.isArray(v) ? v : undefined);

async function jobsGuarded(fn) {
  try {
    return { results: await fn() };
  } catch (e) {
    if (e instanceof AuthenticationError) return { error: text(`${e.message} For this MCP server, put it in the "env" block of the client config, then restart the client.`, true) };
    if (e instanceof StonebridgeError) return { error: text(e.message, true) };
    throw e;
  }
}

function pay(j) {
  if (j.salaryMin == null && j.salaryMax == null) return null;
  const range = [j.salaryMin, j.salaryMax].filter((n) => n != null).map((n) => num(Number(n)));
  const per = j.salaryPeriod ? ` per ${String(j.salaryPeriod).replace(/^1\s+/, '').toLowerCase()}` : '';
  return `${[...new Set(range)].join(' to ')} ${j.salaryCurrency ?? ''}`.trim() + per;
}
const day = (d) => (d ? String(d).slice(0, 10) : null);
const counts = (o, n) => Object.entries(o ?? {}).slice(0, n).map(([k, v]) => `${k} ${num(v)}`).join(', ');

async function jobsTool(args) {
  const withText = yes(args.include_descriptions);
  const offset = clampInt(args.offset, 0, 20000, 0);
  const { results, error } = await jobsGuarded(() => searchJobs({
    title: words(args.title), exclude: words(args.exclude), location: words(args.location), team: words(args.team), tool: words(args.tool),
    ats: words(args.ats), company: words(args.company), days: args.days == null ? undefined : clampInt(args.days, 1, 365, 30),
    remote: yes(args.remote_only) || undefined, salary: yes(args.with_salary_only) || undefined,
    perCompany: args.max_per_company == null ? undefined : clampInt(args.max_per_company, 1, 1000, 1),
    description: withText, limit: clampInt(args.max_results, 1, MAX_JOBS, 10), offset: offset || undefined,
  }));
  if (error) return error;
  if (!results.length) return text('No open jobs match. Try fewer filters, a wider location or more days.');
  const max = Math.max(1_000, Math.floor(OUTPUT_BUDGET / results.length));
  const blocks = results.map((j, i) => {
    const meta = [j.location || (j.countries ?? []).join(', '), j.remote ? 'remote' : null, pay(j), j.postedAt ? `posted ${day(j.postedAt)}` : null].filter(Boolean).join(' · ');
    let b = `${offset + i + 1}. ${j.title} at ${j.company}\n   ${meta}\n   ${j.url}`;
    if (j.tools?.length) b += `\n   Tools named: ${j.tools.join(', ')}`;
    if (withText && j.description) b += `\n   ${j.description.length > max ? `${j.description.slice(0, max)}\n   [shortened; the full ad is at the link]` : j.description}`;
    return b;
  });
  return text([`${results.length} ${results.length === 1 ? "job" : "jobs"}, newest first:`, ...blocks].join('\n\n'));
}

async function companiesTool(args) {
  const offset = clampInt(args.offset, 0, 20000, 0);
  const days = clampInt(args.days, 1, 365, 30);
  const { results, error } = await jobsGuarded(() => getHiringCompanies({
    title: words(args.title), team: words(args.team), tool: words(args.tool), ats: words(args.ats), location: words(args.location),
    days, minJobs: args.min_jobs == null ? undefined : clampInt(args.min_jobs, 1, 1000, 1),
    limit: clampInt(args.max_results, 1, MAX_COMPANIES, 10), offset: offset || undefined,
  }));
  if (error) return error;
  if (!results.length) return text('No companies match. Try fewer filters, a wider location or more days.');
  const blocks = results.map((c, i) => {
    const lines = [`## ${offset + i + 1}. ${c.company}${c.website ? ` (${c.website})` : ''}`,
      `Matching jobs posted in the last ${days} days: ${num(c.matchingJobs)}`,
      `All open jobs: ${num(c.openJobs)} (${num(c.newJobs7d)} new in 7 days, ${num(c.newJobs30d)} in 30)`];
    if (Object.keys(c.newTeams30d ?? {}).length) lines.push(`New jobs by team, 30 days: ${counts(c.newTeams30d, 5)}`);
    if (c.toolsMentioned?.length) lines.push(`Tools named in its ads: ${c.toolsMentioned.slice(0, 8).map((t) => `${t.tool} ${num(t.jobs)}`).join(', ')}`);
    if (c.countries?.length) lines.push(`Countries: ${c.countries.slice(0, 8).join(', ')}`);
    for (const j of (c.matchedJobs ?? []).slice(0, 5)) lines.push(`- ${[j.title, j.location, day(j.postedAt)].filter(Boolean).join(' · ')}\n  ${j.url}`);
    return lines.join('\n');
  });
  return text([`${results.length} ${results.length === 1 ? "company" : "companies"}, most matching jobs first:`, ...blocks].join('\n\n'));
}

const HANDLERS = {
  get_youtube_transcript: getOne, get_youtube_transcripts: getMany, search_youtube: searchTool,
  get_youtube_comments: commentsTool, get_youtube_video_details: detailsTool, get_youtube_channel_details: channelDetailsTool,
  get_youtube_channel_transcripts: channelTool, search_jobs: jobsTool, find_companies_hiring: companiesTool,
};

// ---------- JSON-RPC over stdio ----------

class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function send(msg) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
}

async function dispatch(method, params) {
  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      return {
        protocolVersion: SUPPORTED_PROTOCOLS.includes(asked) ? asked : DEFAULT_PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: 'stonebridgeapi', title: 'Stonebridge', version: VERSION },
        instructions: 'YouTube tools that work where fetching youtube.com directly is blocked. ' +
          'What a video says: get_youtube_transcript (one) or get_youtube_transcripts (up to 50). ' +
          'Find videos on a topic: search_youtube (set include_transcripts to read them too). ' +
          'What viewers say: get_youtube_comments. Views, likes, dates, descriptions: get_youtube_video_details. ' +
          'Subscribers, total views and links of a channel, or channels on a topic: get_youtube_channel_details. ' +
          'What a channel covers: get_youtube_channel_transcripts. ' +
          'Open jobs from company career sites: search_jobs. Which companies are hiring for a team, tool or country: find_companies_hiring.',
      };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS };
    case 'tools/call': {
      const name = params?.name;
      const handler = HANDLERS[name];
      if (!handler) throw new RpcError(-32602, `Unknown tool: ${name}`);
      const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      try {
        return await handler(args);
      } catch (e) {
        return text(String(e?.message ?? e), true);
      }
    }
    default:
      throw new RpcError(-32601, `Method not found: ${method}`);
  }
}

async function handle(line) {
  let msg;
  try { msg = JSON.parse(line); } catch {
    return send({ id: null, error: { code: -32700, message: 'Parse error' } });
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.method !== 'string') {
    // Responses to server requests (we send none) and malformed messages.
    if (msg && typeof msg === 'object' && !Array.isArray(msg) && 'id' in msg && !('result' in msg || 'error' in msg)) {
      send({ id: msg.id, error: { code: -32600, message: 'Invalid Request' } });
    } else if (Array.isArray(msg)) {
      send({ id: null, error: { code: -32600, message: 'Invalid Request: batches are not supported' } });
    }
    return;
  }
  const isNotification = !('id' in msg) || msg.id === null;
  if (isNotification) return; // notifications/initialized, notifications/cancelled, ...: nothing to answer
  try {
    send({ id: msg.id, result: await dispatch(msg.method, msg.params) });
  } catch (e) {
    const code = e instanceof RpcError ? e.code : -32603;
    if (!(e instanceof RpcError)) console.error('[stonebridgeapi-mcp]', e);
    send({ id: msg.id, error: { code, message: e instanceof RpcError ? e.message : `Internal error: ${e?.message ?? e}` } });
  }
}

let buffer = '';
const pending = new Set();
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, nl).replace(/\r$/, '');
    buffer = buffer.slice(nl + 1);
    if (!line.trim()) continue;
    const p = handle(line).finally(() => pending.delete(p));
    pending.add(p);
  }
});
process.stdin.on('end', async () => {
  if (buffer.trim()) await handle(buffer);
  await Promise.allSettled([...pending]);
  process.exitCode = 0; // not exit(): that aborts Node on Windows while fetch closes its sockets
});
console.error(`[stonebridgeapi-mcp] v${VERSION} ready on stdio`);
