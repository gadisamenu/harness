// Product memory: what a product learned in one run, kept for the next run of the same product.
// Saved on every release, after live sampling, and by hand after a hotfix (scripts/remember.js).
// It lives outside work/ (which is cleared between runs): $HARNESS_MEMORY, default <repo>/memory/<product>/.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, WORK } from './paths.js';

export const MEMORY = process.env.HARNESS_MEMORY || path.join(ROOT, 'memory');
const dirOf = pid => path.join(MEMORY, pid);
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// Real samples only accumulate: an empty or failed result (a brownout) never replaces a real record, and lists are unioned (newest first, capped).
const blank = v => v == null || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && 'error' in v && Object.keys(v).length === 1);
export function mergeKept(kept, fresh) {
  const out = { ...kept };
  for (const [k, v] of Object.entries(fresh ?? {})) {
    if (blank(v)) continue;
    if (Array.isArray(v) && Array.isArray(out[k])) { const seen = new Set(); out[k] = [...v, ...out[k]].filter(x => !blank(x) && !seen.has(JSON.stringify(x)) && seen.add(JSON.stringify(x))).slice(0, 8); }
    else out[k] = v;
  }
  return out;
}

/** Snapshot the product as it is now: live handlers.js (hotfixes included), mold, checks, real samples, transcript. */
export function remember(pid, { mold, samples, convo, version, run, note } = {}) {
  const d = dirOf(pid); fs.mkdirSync(d, { recursive: true });
  const prod = path.join(WORK, 'products', pid), checks = path.join(WORK, 'checks', pid, 'checks.json');
  const handlers = fs.existsSync(path.join(prod, 'handlers.js')) ? fs.readFileSync(path.join(prod, 'handlers.js'), 'utf8') : null;
  if (handlers) fs.writeFileSync(path.join(d, 'handlers.js'), handlers);
  if (mold) fs.writeFileSync(path.join(d, 'mold.json'), JSON.stringify(mold, null, 1));
  if (fs.existsSync(checks)) fs.copyFileSync(checks, path.join(d, 'checks.json'));
  if (samples && Object.keys(samples).length) fs.writeFileSync(path.join(d, 'samples.json'), JSON.stringify(mergeKept(readJson(path.join(d, 'samples.json')) ?? {}, samples), null, 1));
  // The transcript accumulates across runs (newest first, de-duplicated by person+question+answer, capped): a short or failed interview never erases what people said before.
  if (convo?.length) { const old = readJson(path.join(d, 'transcript.json')) ?? []; const seen = new Set(); const k = e => [e.persona, e.q, e.a].join('\u0000');
    fs.writeFileSync(path.join(d, 'transcript.json'), JSON.stringify([...convo, ...old].filter(e => !seen.has(k(e)) && seen.add(k(e))).slice(0, 120), null, 1)); }
  const meta = readJson(path.join(d, 'meta.json')) ?? { history: [] };
  meta.product = pid; meta.version = version ?? meta.version; meta.run = run ?? meta.run; meta.updated = new Date().toISOString();
  meta.history.push({ at: meta.updated, version: meta.version, run: meta.run, note: note ?? 'snapshot', handlers: !!handlers });
  meta.history = meta.history.slice(-30);
  fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify(meta, null, 1));
  return d;
}

/** What an earlier run left for this product, or null. NOTES.md is free text a person (or a hotfix) wrote: lessons to pass on. */
export function recall(pid) {
  const d = dirOf(pid); if (!fs.existsSync(path.join(d, 'meta.json'))) return null;
  const read = f => (fs.existsSync(path.join(d, f)) ? fs.readFileSync(path.join(d, f), 'utf8') : null);
  return { dir: d, meta: readJson(path.join(d, 'meta.json')), handlers: read('handlers.js'), mold: readJson(path.join(d, 'mold.json')), checks: readJson(path.join(d, 'checks.json')), samples: readJson(path.join(d, 'samples.json')) ?? {}, transcript: readJson(path.join(d, 'transcript.json')) ?? [], notes: read('NOTES.md') };
}

/** Rule ids whose text differs between two molds (or exist in only one): the rules a rebuild must re-check. */
export function changedRuleIds(prev, next) {
  const m = x => Object.fromEntries([...(x?.rules ?? []), ...(x?.defaults ?? [])].map(r => [r.id, String(r.text ?? '').replace(/\s+/g, ' ').trim()]));
  const a = m(prev), b = m(next);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]);
}
