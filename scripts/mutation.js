// Planted-bug record: mutate a released handlers.js and see which gate checks catch each mutation.
// usage: node scripts/mutation.js <product> <handlers-dir>   (checks are read from the checks repo in $SIMHOURS_WORKDIR)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runChecks, checksDir } from '../src/gate.js';
const OUT = process.env.HARNESS_OUT || path.resolve(import.meta.dirname, '..');
const [pid, dir] = process.argv.slice(2);
const src = fs.readFileSync(path.join(dir, 'handlers.js'), 'utf8');
const cases = JSON.parse(fs.readFileSync(path.join(checksDir(pid), 'checks.json'), 'utf8'));
const muts = [];
for (const m of src.matchAll(/(?<![\w.'"-])(\d+(?:\.\d+)?)(?![\w'"-])/g)) { if (['0', '1'].includes(m[1])) continue; muts.push({ kind: 'number+1', at: m.index, find: m[1], to: String(+m[1] + (m[1].includes('.') ? 0.05 : 1)) }); }
for (const m of src.matchAll(/ (<=|>=|<|>) /g)) muts.push({ kind: 'flip ' + m[1], at: m.index, find: m[0], to: ` ${{ '<=': '<', '>=': '>', '<': '<=', '>': '>=' }[m[1]]} ` });
for (const m of src.matchAll(/idempotency_key/g)) muts.push({ kind: 'drop idempotency_key', at: m.index, find: m[0], to: 'x_ignored_key' });
for (const m of src.matchAll(/status: 'deferred'/g)) muts.push({ kind: "deferred->handled", at: m.index, find: m[0], to: "status: 'handled'" });
const sample = muts.sort((a, b) => a.at - b.at).slice(0, 60);
const results = [];
for (const m of sample) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'mut-')); fs.writeFileSync(path.join(t, 'handlers.js'), src.slice(0, m.at) + m.to + src.slice(m.at + m.find.length));
  let r; try { r = await runChecks({ pid, dir: t, cases }); } catch (e) { r = [{ ok: false, rule: 'load', name: 'load', fails: [e.message] }]; }
  const killers = r.filter(x => !x.ok); results.push({ mutation: m.kind, line: src.slice(0, m.at).split('\n').length, original: m.find.trim(), mutated: m.to.trim(), caught: killers.length > 0, caught_by_rules: [...new Set(killers.map(k => k.rule))] });
  fs.rmSync(t, { recursive: true, force: true });
}
const caught = results.filter(r => r.caught).length;
const rec = { product: pid, handlers: dir, at: new Date().toISOString(), mutations: results.length, caught, survived: results.length - caught, results };
fs.mkdirSync(path.join(OUT, 'ledger'), { recursive: true }); fs.writeFileSync(path.join(OUT, 'ledger', `mutation-${pid}.json`), JSON.stringify(rec, null, 1));
console.log(`${caught}/${results.length} planted bugs caught; survivors:`); for (const r of results.filter(r => !r.caught)) console.log(' line', r.line, r.mutation, r.original, '->', r.mutated);
