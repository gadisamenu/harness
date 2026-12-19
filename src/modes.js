// Modes and domain packs. Mode is read on every use, so it can be switched while the harness runs.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, WORK } from './paths.js';

const cfg = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'config/modes.json'), 'utf8'));
const MODE_FILE = () => path.join(WORK, 'mode.json');
export function currentModeName() {
  try { const m = JSON.parse(fs.readFileSync(MODE_FILE(), 'utf8')).mode; if (cfg().modes[m]) return m; } catch {}
  return process.env.HARNESS_MODE && cfg().modes[process.env.HARNESS_MODE] ? process.env.HARNESS_MODE : cfg().default;
}
export function setMode(name) { if (!cfg().modes[name]) throw new Error('unknown mode ' + name + '; have ' + Object.keys(cfg().modes).join(', ')); fs.mkdirSync(WORK, { recursive: true }); fs.writeFileSync(MODE_FILE(), JSON.stringify({ mode: name, at: new Date().toISOString() })); return name; }
export const listModes = () => Object.keys(cfg().modes);
/** Mode config for a kind of work. Change orders may name a different mode (change_mode) because speed matters there. */
export function mode(forChange = false, mold = null) {
  let name = currentModeName(); let m = cfg().modes[name]; let why = null;
  if (m.auto_rules && mold) { const n = (mold.rules ?? []).length; const pick = m.auto_rules.find(([max]) => n <= max)?.[1]; if (pick && cfg().modes[pick]) { why = `auto: ${n} rules -> ${pick}`; const base = m; name = pick; m = { ...cfg().modes[pick], interviewer: base.interviewer, mold: base.mold, change_mode: base.change_mode }; } }
  if (forChange && m.change_mode && cfg().modes[m.change_mode]) { name = m.change_mode; m = cfg().modes[name]; }
  return { name, why, ...m };
}
export const agents = () => { const a = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/agents.json'), 'utf8')); delete a._note; return a; };

/** Domain packs: generic.md always, plus every pack whose keywords appear in the text. Returns {text, packs}. */
export function domainHints(text, only = null) {
  const dir = path.join(ROOT, 'config/domains'); const lc = String(text).toLowerCase(); const packs = []; let out = '';
  for (const f of fs.readdirSync(dir).sort()) {
    const body = fs.readFileSync(path.join(dir, f), 'utf8'); const kw = (body.match(/^keywords:\s*(.*)$/m)?.[1] ?? '').split(',').map(s => s.trim()).filter(Boolean);
    if (only ? (f === 'generic.md' || only.includes(f.replace('.md', ''))) : (f === 'generic.md' || kw.filter(k => lc.includes(k)).length >= 2)) { packs.push(f.replace('.md', '')); out += `\n[${f}]\n` + body.replace(/^keywords:.*\n/m, ''); }
  }
  return { text: out, packs };
}
