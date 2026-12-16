#!/usr/bin/env node
// npx stonebridgeapi URL [URL ...] [--lang de,en] [--translate es] [--format text|srt|vtt|json] [--strict]
// npx stonebridgeapi mcp   runs the MCP server over stdio (same as the stonebridgeapi-mcp bin)
if (process.argv[2] === 'mcp') await import('./mcp.mjs');
else await runCli(process.argv.slice(2));

async function runCli(args) {
  const { getTranscripts, StonebridgeError, VERSION } = await import('../dist/index.mjs');
  const opt = { format: 'text', lang: undefined, strict: false };
  const videos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--lang') opt.lang = args[++i];
    else if (a === '--translate') opt.translate = args[++i];
    else if (a === '--format') opt.format = args[++i];
    else if (a === '--strict') opt.strict = true;
    else if (a === '--version') { console.log(VERSION); process.exit(0); }
    else if (a === '-h' || a === '--help') videos.length = 0, args.length = 0;
    else videos.push(a);
  }
  if (!videos.length || !['text', 'srt', 'vtt', 'json'].includes(opt.format)) {
    console.error('usage: stonebridgeapi <youtube-url-or-id> [...] [--lang de,en] [--translate es] [--format text|srt|vtt|json] [--strict]\n' +
      '       stonebridgeapi mcp    (MCP server over stdio)\nNeeds APIFY_TOKEN in the environment.');
    process.exit(2);
  }
  try {
    const results = await getTranscripts(videos, {
      language: opt.lang, translateTo: opt.translate, fallbackToDefault: !opt.strict,
      outputFormat: { text: 'text', srt: 'srt', vtt: 'vtt', json: 'all' }[opt.format],
    });
    if (opt.format === 'json') console.log(JSON.stringify(results, null, 2));
    let failed = 0;
    for (const r of results) {
      if (r.status !== 'ok') { failed++; console.error(`${r.input}: ${r.status}: ${r.error ?? ''}`); continue; }
      if (r.translationStatus === 'failed') console.error(`${r.input}: not translated, this is the original (${r.translationError ?? ''})`);
      if (opt.format === 'json') continue;
      if (results.length > 1) console.log(`# ${r.title ?? r.videoId}`);
      console.log(r[opt.format] ?? '');
    }
    // exitCode, not exit(): exiting while fetch closes its sockets aborts Node on Windows.
    process.exitCode = failed && failed === results.length ? 1 : 0;
  } catch (e) {
    console.error(`error: ${e instanceof StonebridgeError ? e.message : e}`);
    process.exitCode = 2;
  }
}
