// stonebridgeapi: YouTube transcripts that work from servers (Vercel, AWS Lambda, Cloud Run, Render, Railway, Fly.io).
// No dependencies. Needs Node 18+ (global fetch) or any runtime with fetch (Bun, Deno, edge functions).

export const VERSION = '0.1.0';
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
 * @param {object} [options] { language: "en" | ["de","en"], fallbackToDefault, preferManualCaptions,
 *   outputFormat: "segments"|"srt"|"vtt"|"text"|"all", includeMetadata, includeChapters, token, fetch }
 */
export async function getTranscripts(videos, options = {}) {
  const list = (videos ?? []).filter(Boolean).map(String);
  if (!list.length) return [];
  const { language, fallbackToDefault = true, preferManualCaptions = true, outputFormat = 'segments',
    includeMetadata = true, includeChapters = true, ...rest } = options;
  const items = await runActor(list, {
    ...rest, language: languageParam(language), fallbackToDefault, preferManualCaptions,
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

/**
 * Drop-in for the `youtube-transcript` npm package:
 *   import { YoutubeTranscript } from 'stonebridgeapi';
 *   const items = await YoutubeTranscript.fetchTranscript('dQw4w9WgXcQ', { lang: 'en' });
 * Returns [{ text, duration, offset, lang }] with offset and duration in MILLISECONDS.
 */
export class YoutubeTranscript {
  static async fetchTranscript(videoId, config = {}) {
    const { lang, fetch: fetchImpl, token } = config;
    const [r] = await getTranscripts([videoId], {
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

export default { getTranscript, getTranscripts, fetchTranscript, YoutubeTranscript, extractVideoId, runActor, VERSION };
