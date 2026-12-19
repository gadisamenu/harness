import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Working files (product repos, checks repo, process state). In the sandbox: $SIMHOURS_WORKDIR.
export const WORK = process.env.SIMHOURS_WORKDIR || path.join(ROOT, 'work');
// Where records (ledger, conversations, deliveries, RELEASES.md) are written. Tests set HARNESS_OUT elsewhere so they never pollute the submitted records.
export const OUT = process.env.HARNESS_OUT || ROOT;
// Config (modes, agents, prices, domain packs) is re-read on every use; mount another directory here to change it without rebuilding the image.
export const CONFIG = process.env.HARNESS_CONFIG || path.join(ROOT, 'config');

// Load .env (gitignored) into process.env without overriding real environment variables. Keys are never logged or written elsewhere.
import fs from 'node:fs';
try { for (const l of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) { const i = l.indexOf('='); if (i > 0 && !(l.slice(0, i) in process.env)) process.env[l.slice(0, i).trim()] = l.slice(i + 1).trim(); } } catch {}
