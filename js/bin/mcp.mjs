#!/usr/bin/env node
// Stonebridge MCP server: YouTube transcripts as MCP tools, over stdio. No dependencies.
//   npx -y stonebridgeapi mcp          (or: npx -y -p stonebridgeapi stonebridgeapi-mcp)
// Needs APIFY_TOKEN in the environment. Protocol: newline-delimited JSON-RPC 2.0 on stdin/stdout.
// Only protocol messages go to stdout; logs go to stderr.
import { getTranscripts, AuthenticationError, StonebridgeError, VERSION } from '../dist/index.mjs';

// Anything that calls console.log must not corrupt the protocol stream.
console.log = console.info = console.debug = console.error;

const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
const DEFAULT_PROTOCOL = '2025-06-18';
const MAX_BATCH = 50;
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

const TOOLS = [
  {
    name: 'get_youtube_transcript',
    title: 'Get YouTube transcript',
    description:
      'Get the transcript (captions/subtitles) of a YouTube video, with its title, channel and language. ' +
      'Works for regular videos, Shorts and live replays, in any language the video has, including auto-generated captions. ' +
      'Use this instead of fetching youtube.com yourself: it works from servers and cloud IPs where direct YouTube scraping ' +
      'is blocked ("Sign in to confirm you\'re not a bot", HTTP 429, RequestBlocked), with no proxies, cookies or Google API key. ' +
      'Long videos (3+ hours) come back complete. Use it to summarize, quote, search or answer questions about a video.',
    inputSchema: {
      type: 'object',
      properties: {
        video: { type: 'string', description: 'YouTube URL (watch, youtu.be, shorts, live, embed) or 11-character video ID.' },
        ...COMMON_PROPS,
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
        ...COMMON_PROPS,
      },
      required: ['videos'],
    },
    annotations: { title: 'Get many YouTube transcripts', readOnlyHint: true, openWorldHint: true },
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
  const timestamps = args.include_timestamps === true || args.include_timestamps === 'true';
  // Ask the API only for what we print, to keep responses small.
  const outputFormat = format === 'text' ? (timestamps ? 'segments' : 'text') : format;
  return { format, timestamps, options: { language: args.language || undefined, outputFormat, includeChapters: false } };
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
  const blocks = results.map((r, i) =>
    r.status === 'ok'
      ? `## ${i + 1}. ${r.title ?? r.videoId}\n${header(r)}\n\n${body(r, format, timestamps)}`
      : `## ${i + 1}. FAILED\n${failure(r)}`);
  return text([`${ok} of ${results.length} transcripts returned.`, ...blocks].join('\n\n'), ok === 0);
}

const HANDLERS = { get_youtube_transcript: getOne, get_youtube_transcripts: getMany };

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
        serverInfo: { name: 'stonebridgeapi', title: 'Stonebridge YouTube Transcripts', version: VERSION },
        instructions: 'Use get_youtube_transcript (one video) or get_youtube_transcripts (up to 50) whenever you need what is said in a YouTube video. ' +
          'They work where fetching youtube.com directly is blocked.',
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
  process.exit(0);
});
console.error(`[stonebridgeapi-mcp] v${VERSION} ready on stdio`);
