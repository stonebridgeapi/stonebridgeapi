#!/usr/bin/env node
// npx stonebridgeapi URL [URL ...] [--lang de,en] [--format text|srt|vtt|json] [--strict]
import { getTranscripts, StonebridgeError, VERSION } from '../dist/index.mjs';

const args = process.argv.slice(2);
const opt = { format: 'text', lang: undefined, strict: false };
const videos = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--lang') opt.lang = args[++i];
  else if (a === '--format') opt.format = args[++i];
  else if (a === '--strict') opt.strict = true;
  else if (a === '--version') { console.log(VERSION); process.exit(0); }
  else if (a === '-h' || a === '--help') videos.length = 0, args.length = 0;
  else videos.push(a);
}
if (!videos.length || !['text', 'srt', 'vtt', 'json'].includes(opt.format)) {
  console.error('usage: stonebridgeapi <youtube-url-or-id> [...] [--lang de,en] [--format text|srt|vtt|json] [--strict]\nNeeds APIFY_TOKEN in the environment.');
  process.exit(2);
}
try {
  const results = await getTranscripts(videos, {
    language: opt.lang, fallbackToDefault: !opt.strict,
    outputFormat: { text: 'text', srt: 'srt', vtt: 'vtt', json: 'all' }[opt.format],
  });
  if (opt.format === 'json') console.log(JSON.stringify(results, null, 2));
  let failed = 0;
  for (const r of results) {
    if (r.status !== 'ok') { failed++; console.error(`${r.input}: ${r.status}: ${r.error ?? ''}`); continue; }
    if (opt.format === 'json') continue;
    if (results.length > 1) console.log(`# ${r.title ?? r.videoId}`);
    console.log(r[opt.format] ?? '');
  }
  process.exit(failed && failed === results.length ? 1 : 0);
} catch (e) {
  console.error(`error: ${e instanceof StonebridgeError ? e.message : e}`);
  process.exit(2);
}
