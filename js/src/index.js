// stonebridgeapi: YouTube transcripts, search, comments and video details that work from servers
// (Vercel, AWS Lambda, Cloud Run, Render, Railway, Fly.io).
// No dependencies. The youtube-transcript drop-in asks YouTube directly first and only uses
// Stonebridge when YouTube refuses. Needs Node 18+ (global fetch) or any runtime with fetch (Bun, Deno, edge functions).

export const VERSION = '0.6.0';
const ACTOR_ID = 'stonebridgeapi~youtube-transcript-api';
const API_BASE = 'https://api.apify.com/v2';
const BATCH_SIZE = 100;
const RUN_MEMORY_MB = 256;
const TOKEN_ENV_VARS = ['STONEBRIDGE_API_TOKEN', 'APIFY_TOKEN', 'APIFY_API_TOKEN'];
const TOKEN_HELP =
  'No API token found. Get a free one at https://console.apify.com/settings/integrations ' +
  'and set it as the APIFY_TOKEN environment variable (or pass { token }).';

export class StonebridgeError extends Error {
  constructor(message) { super(message); this.name = 'StonebridgeError'; }
}
export class AuthenticationError extends StonebridgeError {
  constructor(message) { super(message); this.name = 'AuthenticationError'; }
}
export class InsufficientCreditError extends StonebridgeError {
  constructor(message) { super(message); this.name = 'InsufficientCreditError'; }
}
export class TranscriptError extends StonebridgeError {
  constructor(message, result) { super(message); this.name = 'TranscriptError'; this.result = result; this.videoId = result?.videoId ?? null; this.status = result?.status ?? 'error'; }
}

// ---- youtube-transcript (npm) compatible errors ----
export class YoutubeTranscriptError extends TranscriptError {
  constructor(message, result) { super(`[YoutubeTranscript] 🚨 ${message}`, result); this.name = 'YoutubeTranscriptError'; }
}
export class YoutubeTranscriptDisabledError extends YoutubeTranscriptError {
  constructor(videoId, result) { super(`Transcript is disabled on this video (${videoId})`, result); this.name = 'YoutubeTranscriptDisabledError'; }
}
export class YoutubeTranscriptNotAvailableError extends YoutubeTranscriptError {
  constructor(videoId, result) { super(`No transcripts are available for this video (${videoId})`, result); this.name = 'YoutubeTranscriptNotAvailableError'; }
}
export class YoutubeTranscriptNotAvailableLanguageError extends YoutubeTranscriptError {
  constructor(lang, availableLangs, videoId, result) {
    super(`No transcripts are available in ${lang} this video (${videoId}). Available languages: ${availableLangs.join(', ')}`, result);
    this.name = 'YoutubeTranscriptNotAvailableLanguageError';
  }
}
export class YoutubeTranscriptVideoUnavailableError extends YoutubeTranscriptError {
  constructor(videoId, result) { super(`The video is no longer available (${videoId})`, result); this.name = 'YoutubeTranscriptVideoUnavailableError'; }
}
export class YoutubeTranscriptTooManyRequestError extends YoutubeTranscriptError {
  constructor(result) { super('YouTube is receiving too many requests from this IP and now requires solving a captcha to continue', result); this.name = 'YoutubeTranscriptTooManyRequestError'; }
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function extractVideoId(value) {
  let v = String(value ?? '').trim();
  if (VIDEO_ID_RE.test(v)) return v;
  if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
  let u;
  try { u = new URL(v); } catch { return null; }
  let host = u.hostname.toLowerCase();
  for (const p of ['www.', 'm.', 'music.']) if (host.startsWith(p)) host = host.slice(p.length);
  if (host === 'youtu.be') {
    const c = u.pathname.replace(/^\/+/, '').split('/')[0];
    return VIDEO_ID_RE.test(c) ? c : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const q = u.searchParams.get('v');
    if (q && VIDEO_ID_RE.test(q)) return q;
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && ['shorts', 'embed', 'live', 'v', 'e'].includes(parts[0])) {
      return VIDEO_ID_RE.test(parts[1]) ? parts[1] : null;
    }
  }
  return null;
}

// STONEBRIDGE_API_BASE is a hidden test hook (points the client at a local fake API). Default: the Apify API.
function defaultBaseUrl() {
  const env = typeof process !== 'undefined' && process.env ? process.env : {};
  return env.STONEBRIDGE_API_BASE ? String(env.STONEBRIDGE_API_BASE).replace(/\/+$/, '') : API_BASE;
}

function resolveToken(token) {
  if (token) return token;
  const env = typeof process !== 'undefined' && process.env ? process.env : {};
  for (const name of TOKEN_ENV_VARS) if (env[name]) return String(env[name]).trim();
  throw new AuthenticationError(TOKEN_HELP);
}

function languageParam(language) {
  if (!language) return undefined;
  return Array.isArray(language) ? language.join(', ') : String(language);
}

/** Runs the Actor for a list of videos and returns its raw result items. */
export async function runActor(videos, options = {}) {
  const { token, fetch: fetchImpl = globalThis.fetch, baseUrl = defaultBaseUrl(), timeoutMs = 320_000, ...input } = options;
  if (typeof fetchImpl !== 'function') throw new StonebridgeError('No fetch() available. Use Node 18+ or pass { fetch }.');
  const auth = resolveToken(token);
  const url = `${baseUrl}/acts/${ACTOR_ID}/run-sync-get-dataset-items?memory=${RUN_MEMORY_MB}&timeout=300&clean=true`;
  const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  const items = [];
  for (let i = 0; i < videos.length; i += BATCH_SIZE) {
    const chunk = videos.slice(i, i + BATCH_SIZE);
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json', 'User-Agent': `stonebridgeapi-js/${VERSION}` },
        body: JSON.stringify({ ...clean, videos: chunk }),
        signal: ctrl?.signal,
      });
    } catch (e) {
      throw new StonebridgeError(`Could not reach the transcript API: ${e?.message ?? e}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json())?.error?.message ?? ''; } catch { /* ignore */ }
      if (res.status === 401) throw new AuthenticationError(`The API token was rejected (HTTP 401). ${TOKEN_HELP}`);
      if (res.status === 402) throw new InsufficientCreditError(`Your Apify account is out of credit (HTTP 402). Check your plan and usage at https://console.apify.com/billing. ${detail}`.trim());
      throw new StonebridgeError(`Transcript API returned HTTP ${res.status}. ${detail}`.trim());
    }
    const data = await res.json();
    if (!Array.isArray(data)) throw new StonebridgeError('Unexpected response from the transcript API.');
    items.push(...data);
  }
  return items;
}

function matchResults(items, videos) {
  const byInput = new Map(items.map((it) => [it.input, it]));
  const byId = new Map(items.filter((it) => it.videoId).map((it) => [it.videoId, it]));
  return videos.map((v) =>
    byInput.get(v) ?? byId.get(extractVideoId(v)) ??
    { input: v, videoId: extractVideoId(v), status: 'error', error: 'No result returned for this video.' });
}

/**
 * Fetch many transcripts in one call. Never throws for a single bad video:
 * check `status` on each result ("ok", "no_transcript", "invalid_input", "error").
 * @param {string[]} videos URLs or 11-character video IDs
 * @param {object} [options] { language: "en" | ["de","en"], translateTo: "es", fallbackToDefault, preferManualCaptions,
 *   outputFormat: "segments"|"srt"|"vtt"|"text"|"all", includeMetadata, includeChapters, token, fetch }
 */
export async function getTranscripts(videos, options = {}) {
  const list = (videos ?? []).filter(Boolean).map(String);
  if (!list.length) return [];
  const { language, translateTo, fallbackToDefault = true, preferManualCaptions = true, outputFormat = 'segments',
    includeMetadata = true, includeChapters = true, ...rest } = options;
  const items = await runActor(list, {
    ...rest, language: languageParam(language), translateTo: translateTo || undefined, fallbackToDefault, preferManualCaptions,
    outputFormat, includeMetadata, includeChapters,
  });
  return matchResults(items, list);
}

function throwFor(r, language, compat) {
  if (r.status === 'ok') return;
  const vid = r.videoId ?? r.input;
  if (compat) {
    if (r.status === 'invalid_input') throw new YoutubeTranscriptVideoUnavailableError(vid, r);
    if (r.status === 'no_transcript') {
      if ('availableDefaultLanguage' in r) {
        throw new YoutubeTranscriptNotAvailableLanguageError(languageParam(language) ?? '', r.availableDefaultLanguage ? [r.availableDefaultLanguage] : [], vid, r);
      }
      throw new YoutubeTranscriptDisabledError(vid, r);
    }
    throw new YoutubeTranscriptError(r.error ?? 'Could not retrieve the transcript', r);
  }
  throw new TranscriptError(`${vid}: ${r.status}: ${r.error ?? 'no transcript'}`, r);
}

/** Fetch one transcript. Throws TranscriptError when there is none. */
export async function getTranscript(video, options = {}) {
  const [r] = await getTranscripts([video], options);
  throwFor(r, options.language, false);
  return r;
}

// ---- direct fetch from YouTube (free; works wherever YouTube doesn't block the IP) ----

const YT_CLIENT_VERSION = '20.10.38';
const YT_PLAYER_URL = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
const YT_ANDROID_UA = `com.google.android.youtube/${YT_CLIENT_VERSION} (Linux; U; Android 14)`;
const YT_WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decodeEntities(text) {
  // &amp; first: YouTube's classic captions escape entities twice (&amp;#39;).
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));
}

/** Parses YouTube caption XML (srv3 `<p t d>` or classic `<text start dur>`). Times in ms. */
export function parseCaptionXml(xml, lang) {
  const out = [];
  for (const m of xml.matchAll(/<p\s+t="(\d+)"\s+d="(\d+)"[^>]*>([\s\S]*?)<\/p>/g)) {
    const words = [...m[3].matchAll(/<s[^>]*>([^<]*)<\/s>/g)].map((w) => w[1]).join('');
    const text = decodeEntities(words || m[3].replace(/<[^>]+>/g, '')).trim();
    if (text) out.push({ text, duration: parseInt(m[2], 10), offset: parseInt(m[1], 10), lang });
  }
  if (out.length) return out;
  for (const m of xml.matchAll(/<text start="([^"]*)" dur="([^"]*)"[^>]*>([\s\S]*?)<\/text>/g)) {
    const text = decodeEntities(m[3].replace(/<[^>]+>/g, '')).trim();
    if (text) out.push({ text, duration: Math.round(parseFloat(m[2]) * 1000), offset: Math.round(parseFloat(m[1]) * 1000), lang });
  }
  return out;
}

function inlineJson(html, name) {
  const start = html.indexOf(`var ${name} = `);
  if (start === -1) return null;
  let depth = 0;
  for (let i = start + name.length + 7; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}' && --depth === 0) {
      try { return JSON.parse(html.slice(start + name.length + 7, i + 1)); } catch { return null; }
    }
  }
  return null;
}

/** Asks YouTube directly. Throws the youtube-transcript error classes. */
async function fetchDirect(id, lang, fetchImpl) {
  let tracks;
  try {
    const res = await fetchImpl(YT_PLAYER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': YT_ANDROID_UA },
      body: JSON.stringify({ context: { client: { clientName: 'ANDROID', clientVersion: YT_CLIENT_VERSION } }, videoId: id }),
    });
    if (res.ok) tracks = (await res.json())?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  } catch { /* try the watch page next */ }
  if (!Array.isArray(tracks) || !tracks.length) {
    const page = await (await fetchImpl(`https://www.youtube.com/watch?v=${id}`, {
      headers: { 'User-Agent': YT_WEB_UA, ...(lang ? { 'Accept-Language': lang } : {}) },
    })).text();
    if (page.includes('class="g-recaptcha"')) throw new YoutubeTranscriptTooManyRequestError();
    if (!page.includes('"playabilityStatus":')) throw new YoutubeTranscriptVideoUnavailableError(id);
    tracks = inlineJson(page, 'ytInitialPlayerResponse')?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (!Array.isArray(tracks) || !tracks.length) throw new YoutubeTranscriptDisabledError(id);
  }
  const track = lang ? tracks.find((t) => t.languageCode === lang) : tracks[0];
  if (!track) throw new YoutubeTranscriptNotAvailableLanguageError(lang, tracks.map((t) => t.languageCode), id);
  let url;
  try { url = new URL(track.baseUrl); } catch { throw new YoutubeTranscriptNotAvailableError(id); }
  if (!url.hostname.endsWith('.youtube.com')) throw new YoutubeTranscriptNotAvailableError(id);
  const res = await fetchImpl(url.href, { headers: { 'User-Agent': YT_WEB_UA, ...(lang ? { 'Accept-Language': lang } : {}) } });
  if (!res.ok) throw new YoutubeTranscriptNotAvailableError(id);
  const items = parseCaptionXml(await res.text(), lang ?? track.languageCode);
  if (!items.length) throw new YoutubeTranscriptNotAvailableError(id);
  return items;
}

function hasTokenFor(token) {
  try { resolveToken(token); return true; } catch { return false; }
}

function directEnabled(direct) {
  if (direct === false) return false;
  const env = typeof process !== 'undefined' && process.env ? process.env : {};
  return !/^(0|false|no|off)$/i.test(String(env.STONEBRIDGE_DIRECT ?? ''));
}

let warnedNoToken = false;

/**
 * Drop-in for the `youtube-transcript` npm package:
 *   import { YoutubeTranscript } from 'stonebridgeapi';
 *   const items = await YoutubeTranscript.fetchTranscript('dQw4w9WgXcQ', { lang: 'en' });
 * Returns [{ text, duration, offset, lang }] with offset and duration in MILLISECONDS.
 *
 * It asks YouTube directly first, which is free. Only when YouTube refuses the request
 * (the usual case on Vercel, Lambda, Render and other cloud servers) does it fetch the
 * transcript through Stonebridge on your Apify token. A missing language or a bad video ID
 * never goes to Stonebridge. Pass { direct: false } (or set STONEBRIDGE_DIRECT=0) to skip
 * the direct attempt on servers you know are blocked.
 */
export class YoutubeTranscript {
  static async fetchTranscript(videoId, config = {}) {
    const { lang, fetch: fetchImpl = globalThis.fetch, token, direct } = config;
    const id = extractVideoId(String(videoId ?? ''));
    if (!id) throw new YoutubeTranscriptError('Impossible to retrieve Youtube video ID.');
    let directError = null;
    if (directEnabled(direct)) {
      try {
        return await fetchDirect(id, lang, fetchImpl);
      } catch (e) {
        if (e instanceof YoutubeTranscriptNotAvailableLanguageError) throw e;
        directError = e instanceof YoutubeTranscriptError ? e : new YoutubeTranscriptError(`Could not reach YouTube: ${e?.message ?? e}`);
      }
      if (!hasTokenFor(token)) {
        if (!warnedNoToken && typeof console !== 'undefined') {
          warnedNoToken = true;
          console.warn('[stonebridgeapi] YouTube refused this request, which is normal on cloud servers. Set APIFY_TOKEN and it will be fetched through Stonebridge instead (Apify\'s free plan covers about 2,500 transcripts a month): https://console.apify.com/settings/integrations');
        }
        throw directError;
      }
    }
    const [r] = await getTranscripts([id], {
      language: lang, fallbackToDefault: !lang, outputFormat: 'segments',
      includeMetadata: false, includeChapters: false, fetch: fetchImpl, token,
    });
    throwFor(r, lang, true);
    return (r.segments ?? []).map((s) => ({
      text: s.text,
      duration: Math.round((s.end - s.start) * 1000),
      offset: Math.round(s.start * 1000),
      lang: r.language ?? lang,
    }));
  }
}

export const fetchTranscript = (videoId, config) => YoutubeTranscript.fetchTranscript(videoId, config);

// ---- more YouTube data: search, comments, video details, channel details, channel transcripts ----

export const ACTORS = {
  transcripts: 'stonebridgeapi~youtube-transcript-api',
  channelTranscripts: 'stonebridgeapi~youtube-channel-transcripts',
  search: 'stonebridgeapi~youtube-search-scraper',
  comments: 'stonebridgeapi~youtube-comments-scraper',
  videoDetails: 'stonebridgeapi~youtube-video-details-scraper',
  channels: 'stonebridgeapi~youtube-channel-scraper',
};
const RUNNING = new Set(['READY', 'RUNNING', 'TIMING-OUT', 'ABORTING']);

async function apiCall(fetchImpl, method, url, auth, body, timeoutMs) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  let res;
  try {
    res = await fetchImpl(url, {
      method,
      headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json', 'User-Agent': `stonebridgeapi-js/${VERSION}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: ctrl?.signal,
    });
  } catch (e) {
    throw new StonebridgeError(`Could not reach the Apify API: ${e?.message ?? e}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error?.message ?? ''; } catch { /* ignore */ }
    if (res.status === 401) throw new AuthenticationError(`The API token was rejected (HTTP 401). ${TOKEN_HELP}`);
    if (res.status === 402) throw new InsufficientCreditError(`Your Apify account is out of credit (HTTP 402). Check your plan and usage at https://console.apify.com/billing. ${detail}`.trim());
    throw new StonebridgeError(`Apify API returned HTTP ${res.status}. ${detail}`.trim());
  }
  return res.json();
}

/**
 * Runs any Stonebridge Actor, waits for it to finish (no 300-second limit) and returns all result items.
 * @param {string} actorId e.g. ACTORS.comments
 * @param {object} input the Actor input
 * @param {object} [options] { token, fetch, baseUrl, maxChargeUsd, pollTimeoutMs }
 */
export async function callActor(actorId, input, options = {}) {
  const { token, fetch: fetchImpl = globalThis.fetch, baseUrl = defaultBaseUrl(), maxChargeUsd, pollTimeoutMs = 120_000 } = options;
  if (typeof fetchImpl !== 'function') throw new StonebridgeError('No fetch() available. Use Node 18+ or pass { fetch }.');
  const auth = resolveToken(token);
  const clean = Object.fromEntries(Object.entries(input ?? {}).filter(([, v]) => v !== undefined && v !== null));
  let url = `${baseUrl}/acts/${actorId}/runs?waitForFinish=60`;
  if (maxChargeUsd != null) url += `&maxTotalChargeUsd=${encodeURIComponent(maxChargeUsd)}`;
  let run = (await apiCall(fetchImpl, 'POST', url, auth, clean, pollTimeoutMs))?.data;
  while (run && RUNNING.has(run.status)) {
    run = (await apiCall(fetchImpl, 'GET', `${baseUrl}/actor-runs/${run.id}?waitForFinish=60`, auth, undefined, pollTimeoutMs))?.data;
  }
  if (!run?.id) throw new StonebridgeError('Unexpected response from the Apify API.');
  if (run.status !== 'SUCCEEDED') {
    throw new StonebridgeError(`The run ended with status ${run.status}. Details: https://console.apify.com/view/runs/${run.id}`);
  }
  const items = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await apiCall(fetchImpl, 'GET', `${baseUrl}/datasets/${run.defaultDatasetId}/items?clean=true&offset=${offset}&limit=1000`, auth, undefined, pollTimeoutMs);
    if (!Array.isArray(page)) throw new StonebridgeError('Unexpected dataset response from the Apify API.');
    items.push(...page);
    if (page.length < 1000) break;
  }
  return items;
}

function list(v) {
  return (Array.isArray(v) ? v : [v]).filter((x) => x != null && String(x).trim()).map((x) => String(x).trim());
}
function pick(options, names) {
  return Object.fromEntries(names.filter((n) => options[n] !== undefined).map((n) => [n, options[n]]));
}
const CALL_OPTS = ['token', 'fetch', 'baseUrl', 'maxChargeUsd', 'pollTimeoutMs'];

/**
 * Search YouTube. One result per video, optionally with its full transcript.
 * $1.50 per 1,000 results, plus $2 per 1,000 transcripts when includeTranscripts is on.
 * @param {string|string[]} queries
 * @param {object} [options] { maxResults (per query, default 20), sortBy: 'relevance'|'views',
 *   uploadDate: 'any'|'hour'|'today'|'week'|'month'|'year', duration: 'any'|'short'|'medium'|'long',
 *   includeShorts, onlyWithCaptions, onlyLive, onlyCreativeCommons, includeTranscripts,
 *   transcriptLanguage, transcriptFormat: 'text'|'segments'|'srt'|'vtt'|'all', token, maxChargeUsd }
 */
export async function searchVideos(queries, options = {}) {
  const q = list(queries);
  if (!q.length) return [];
  const { maxResults = 20, transcriptLanguage, ...rest } = options;
  return callActor(ACTORS.search, {
    queries: q, maxResultsPerQuery: maxResults, transcriptLanguage: languageParam(transcriptLanguage),
    ...pick(rest, ['sortBy', 'uploadDate', 'duration', 'includeShorts', 'onlyWithCaptions', 'onlyLive',
      'onlyCreativeCommons', 'includeTranscripts', 'transcriptFormat', 'maxConcurrency']),
  }, pick(options, CALL_OPTS));
}

/**
 * Comments (and optionally replies) of one or more videos. $1 per 1,000 comments.
 * @param {string|string[]} videos URLs or video IDs
 * @param {object} [options] { maxComments (per video, default 100, replies included), sortBy: 'top'|'newest',
 *   includeReplies, maxRepliesPerComment, token, maxChargeUsd }
 */
export async function getComments(videos, options = {}) {
  const v = list(videos);
  if (!v.length) return [];
  return callActor(ACTORS.comments, {
    videos: v, maxComments: options.maxComments ?? 100,
    ...pick(options, ['sortBy', 'includeReplies', 'maxRepliesPerComment', 'maxConcurrency']),
  }, pick(options, CALL_OPTS));
}

/**
 * Details of videos, or of every video on a channel or playlist: exact views and likes, publish date,
 * length, description, hashtags, comment count, channel subscribers. $1.50 per 1,000 videos.
 * @param {string|string[]} videos video, channel or playlist links, or video IDs
 * @param {object} [options] { maxVideosPerSource (default 100), includeTranscripts, transcriptLanguage,
 *   transcriptFormat, token, maxChargeUsd }
 */
export async function getVideoDetails(videos, options = {}) {
  const v = list(videos);
  if (!v.length) return [];
  return callActor(ACTORS.videoDetails, {
    videos: v, maxVideosPerSource: options.maxVideosPerSource ?? 100,
    transcriptLanguage: languageParam(options.transcriptLanguage),
    ...pick(options, ['includeTranscripts', 'transcriptFormat', 'maxConcurrency']),
  }, pick(options, CALL_OPTS));
}

/**
 * Details of YouTube channels: subscribers, exact total views and video count, join date, country,
 * About links, avatar and banner, and whether the channel has a business email (the email itself is
 * never returned). Subscribers are rounded the way YouTube shows them. $1 per 1,000 channels;
 * channels that are not found or terminated are free, and the newest videos are free.
 * @param {string|string[]} [channels] channel links, @handles, channel IDs, or video links (you get the video's channel)
 * @param {object} [options] { searchQueries (find channels by keyword), maxChannelsPerQuery (default 20, up to 500),
 *   includeLatestVideos, maxLatestVideos (default 10, up to 100), token, maxChargeUsd }
 */
export async function getChannels(channels, options = {}) {
  const c = list(channels);
  const q = list(options.searchQueries);
  if (!c.length && !q.length) return [];
  return callActor(ACTORS.channels, {
    channels: c.length ? c : undefined,
    searchQueries: q.length ? q : undefined,
    maxChannelsPerQuery: q.length ? options.maxChannelsPerQuery ?? 20 : undefined,
    includeLatestVideos: options.includeLatestVideos || undefined,
    maxLatestVideos: options.includeLatestVideos ? options.maxLatestVideos ?? 10 : undefined,
    ...pick(options, ['maxConcurrency']),
  }, pick(options, CALL_OPTS));
}

/**
 * Every transcript from one or more channels or playlists, newest first. $2 per 1,000 transcripts;
 * listing and videos without captions are free. Results have the same shape as getTranscripts().
 * @param {string|string[]} channels channel (@handle, /channel/UC..., /videos, /shorts, /streams) or playlist links
 * @param {object} [options] { maxVideos (per channel, default 20), language, outputFormat, fallbackToDefault,
 *   includeChapters, token, maxChargeUsd }
 */
export async function getChannelTranscripts(channels, options = {}) {
  const v = list(channels);
  if (!v.length) return [];
  return callActor(ACTORS.channelTranscripts, {
    videos: v, maxVideosPerSource: options.maxVideos ?? 20, language: languageParam(options.language),
    outputFormat: options.outputFormat ?? 'text',
    ...pick(options, ['fallbackToDefault', 'preferManualCaptions', 'includeMetadata', 'includeChapters', 'maxConcurrency']),
  }, pick(options, CALL_OPTS));
}

// ---- Jobs (on RapidAPI, with its own key) ----

const JOBS_HOST = 'career-site-jobs-api6.p.rapidapi.com';
const JOBS_PAGE = 'https://rapidapi.com/stonebridgeapi-stonebridgeapi-default/api/career-site-jobs-api6/pricing';
const JOBS_KEY_HELP =
  `The jobs API uses a RapidAPI key. Subscribe to the free plan (1,000 jobs a month) at ${JOBS_PAGE} ` +
  'and set the key as the RAPIDAPI_KEY environment variable (or pass { rapidApiKey }).';

async function jobsCall(path, params, options) {
  const env = typeof process !== 'undefined' && process.env ? process.env : {};
  // STONEBRIDGE_JOBS_API_BASE is a hidden test hook, like STONEBRIDGE_API_BASE.
  const { fetch: fetchImpl = globalThis.fetch, jobsBaseUrl = env.STONEBRIDGE_JOBS_API_BASE || `https://${JOBS_HOST}`, pollTimeoutMs = 90_000 } = options;
  if (typeof fetchImpl !== 'function') throw new StonebridgeError('No fetch() available. Use Node 18+ or pass { fetch }.');
  const key = String(options.rapidApiKey ?? env.RAPIDAPI_KEY ?? '').trim();
  if (!key) throw new AuthenticationError(`No RapidAPI key found. ${JOBS_KEY_HELP}`);
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    const value = Array.isArray(v) ? list(v).join(',') : String(v);
    if (value) query.set(k, value);
  }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), pollTimeoutMs) : null;
  let res, body;
  try {
    res = await fetchImpl(`${String(jobsBaseUrl).replace(/\/+$/, '')}${path}?${query}`, {
      headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': JOBS_HOST, 'User-Agent': `stonebridgeapi-js/${VERSION}` },
      signal: ctrl?.signal,
    });
    body = await res.json().catch(() => null);
  } catch (e) {
    throw new StonebridgeError(`Could not reach the jobs API: ${e?.message ?? e}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!res.ok) {
    const detail = typeof body?.message === 'string' ? body.message : '';
    if (res.status === 401 || res.status === 403) throw new AuthenticationError(`RapidAPI refused the key (HTTP ${res.status}). ${detail} ${JOBS_KEY_HELP}`.replace(/ {2,}/g, ' '));
    if (res.status === 429) throw new InsufficientCreditError(`RapidAPI says the plan's limit is used up (HTTP 429). ${detail} Plans: ${JOBS_PAGE}`.replace(/ {2,}/g, ' '));
    throw new StonebridgeError(`Jobs API returned HTTP ${res.status}. ${detail}`.trim());
  }
  if (!Array.isArray(body?.items)) throw new StonebridgeError('Unexpected response from the jobs API.');
  return body.items;
}

/**
 * Open jobs from 16,000+ company career sites (Greenhouse, Lever, Ashby, Recruitee, Personio, Teamtailor, Pinpoint, Gem),
 * newest first, each with a link to the company's own posting. One credit per job on RapidAPI; 1,000 a month are free.
 * Lists can be arrays or comma-separated strings.
 * @param {object} [options] { title, exclude, location, team, tool, company, ats, days, remote, salary, perCompany,
 *   description (default true), limit (default 25, up to 500), offset, rapidApiKey }
 */
export async function searchJobs(options = {}) {
  return jobsCall('/v1/jobs', pick(options, ['title', 'exclude', 'location', 'team', 'tool', 'company', 'ats', 'days',
    'remote', 'salary', 'perCompany', 'description', 'limit', 'offset']), options);
}

/**
 * Companies that are hiring for a team, role, tool or country, most matching jobs first: open jobs, new jobs in
 * 7 and 30 days, teams, tools named in their job ads. Five credits per company on RapidAPI.
 * @param {object} [options] { title, team, tool, location, ats, days (default 30), minJobs, limit (default 25, up to 200), offset, rapidApiKey }
 */
export async function getHiringCompanies(options = {}) {
  return jobsCall('/v1/companies', pick(options, ['title', 'team', 'tool', 'location', 'ats', 'days', 'minJobs', 'limit', 'offset']), options);
}

export default {
  getTranscript, getTranscripts, fetchTranscript, YoutubeTranscript, extractVideoId, runActor, VERSION, parseCaptionXml,
  searchVideos, getComments, getVideoDetails, getChannels, getChannelTranscripts, callActor, ACTORS,
  searchJobs, getHiringCompanies,
};
