// Builds dist/index.mjs (ESM) and dist/index.cjs (CommonJS) from src/index.js. No dependencies.
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('../dist/index.mjs', import.meta.url), src);
const names = [];
let cjs = src
  .replace(/^export (async function|function|class|const) (\w+)/gm, (_, kw, name) => { names.push(name); return `${kw} ${name}`; })
  .replace(/^export default ([\s\S]*?);\s*$/m, (_, obj) => `const __default = ${obj};\n`);
cjs = `'use strict';\n${cjs}\nmodule.exports = { ${names.join(', ')}, default: __default };\n`;
writeFileSync(new URL('../dist/index.cjs', import.meta.url), cjs);
copyFileSync(new URL('../src/index.d.ts', import.meta.url), new URL('../dist/index.d.ts', import.meta.url));
copyFileSync(new URL('../src/index.d.ts', import.meta.url), new URL('../dist/index.d.cts', import.meta.url));
console.log('built', names.length, 'exports');
