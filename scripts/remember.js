// Snapshot a product into memory/ now, e.g. after a hotfix outside the gate, so the next run starts from the fixed code.
// Usage: node scripts/remember.js <product-id> [note]     (reads mold, samples, version and run from work/state/state.json)
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/paths.js';
import { remember } from '../src/memory.js';

const [pid, ...rest] = process.argv.slice(2);
if (!pid) { console.error('usage: node scripts/remember.js <product-id> [note]'); process.exit(1); }
let prod = {};
try { prod = JSON.parse(fs.readFileSync(path.join(WORK, 'state', 'state.json'), 'utf8')).products?.[pid] ?? {}; } catch {}
const conv = fs.existsSync(path.join(process.cwd(), 'conversations')) ? fs.readdirSync('conversations').filter(f => f.startsWith(pid + '-') && f.endsWith('.json') && !/\.(mold|change)\.json$/.test(f)).sort() : [];
const convo = conv.length ? JSON.parse(fs.readFileSync(path.join('conversations', conv.at(-1)), 'utf8')) : undefined;
const d = remember(pid, { mold: prod.mold, samples: prod.samples, convo, version: prod.version, run: prod.run, note: rest.join(' ') || 'manual snapshot' });
console.log('remembered', pid, 'version', prod.version ?? '?', '->', d);
for (const f of fs.readdirSync(d)) console.log('  ', f, fs.statSync(path.join(d, f)).size, 'bytes');
