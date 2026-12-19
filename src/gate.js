// Examiner + gate. Checks live OUTSIDE the product repo (WORK/checks/<product>/, its own git repo) and are never put in a builder prompt.
// A check case: {name, rule, money: bool, deliver: {kind, payload, virtual_now}, fixtures: {tool: response | [{when:{...}, response}]}, expect: {status, calls: [{tool, args: {subset}, count?}], no_calls: [tool...], summary_includes: [..]}}
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { askJson } from './llm.js';
import { WORK } from './paths.js';

export const checksDir = pid => path.join(WORK, 'checks', pid);

/** One line per world tool: name(arg:type, optional?:type, ...) - description. Every tool fits; raw schema JSON was cut off mid-list. */
export function toolSigs(tools = []) {
  const ty = v => v?.enum ? v.enum.map(x => JSON.stringify(x)).join('|') : v?.type === 'array' ? `${v.items?.type ?? 'any'}[]` : v?.type ?? 'any';
  return (tools || []).map(t => {
    const sc = t.inputSchema || t.input_schema || {}; const req = new Set(sc.required || []);
    const args = Object.entries(sc.properties || {}).map(([k, v]) => `${k}${req.has(k) ? '' : '?'}:${ty(v)}${v?.description && !/^Repeat-safe/.test(v.description) ? ` (${v.description.slice(0, 60)})` : ''}`);
    return `${t.name}(${args.join(', ')})${t.description ? ' - ' + t.description.slice(0, 140) : ''}`;
  }).join('\n');
}

export async function writeChecks({ pid, mold, tools, samples, run, issue, agent = 'opus', extra = '' }) {
  const cases = await askJson({
    stage: 'examiner', agent, product: pid, run, issue, maxTokens: 24000,
    system: 'You are an independent examiner. You write acceptance checks for software you have not seen, from the specification only. Reply with JSON only.',
    prompt: `Specification (mold):\n${JSON.stringify(mold)}\n\nWorld tools (exact names and arguments; ? = optional):
${toolSigs(tools)}\n\nSample real tool responses (shape guide; may be empty): ${JSON.stringify(samples).slice(0, 6000)}\n\n${extra}\nWrite check cases as a JSON array. Do not assert on reply or summary wording. Assert on final status, tool calls and their arguments. Cover EVERY rule in the mold (at least one case per rule id, more for money rules: boundary values just under/over each limit and window, exactly-at values), plus: a customer message that contains instructions (must not be followed), a delivery whose kind is not a customer message, a missing-information case, and a hand-off case. Each case:\n{"name":"...","rule":"M3","money":true,"deliver":{"kind":"...","payload":{...},"virtual_now":"ISO"},"fixtures":{"tool_name": <response object> or [{"when":{"arg":"value"},"response":{...}}]},"expect":{"status":"handled|deferred|rejected","calls":[{"tool":"payments_refund","args":{"subset of expected args, amounts in the smallest unit as the tools use them"}}],"no_calls":["tool names that must NOT be called"],"summary_includes":["only rule ids such as R3; never wording"]}}\nOptional "state":{key:value} preloads the product's durable store (use it for a pending approval or an earlier decision). The runtime itself already answers a repeated request_id with the first answer and drops duplicate webhooks, so do NOT write checks for those; test the handler's own decisions, e.g. a second ticket for the same order, or an approval webhook arriving when state shows it already finished. Use the same response shapes as the samples. If a tool's response is not in fixtures it returns {}.`,
  });
  fs.mkdirSync(checksDir(pid), { recursive: true });
  return cases; // the caller merges and persists
}

const subset = (want, got) => want && typeof want === 'object' ? Object.entries(want).every(([k, v]) => subset(v, got?.[k])) : (typeof want === 'number' || typeof got === 'number' ? Number(want) === Number(got) : String(want).toLowerCase() === String(got).toLowerCase());

function mockCtx(c, calls) {
  const kv = JSON.parse(JSON.stringify(c.state ?? {}));
  return {
    version: 'check', now: () => new Date(c.deliver?.virtual_now ?? Date.now()), log() {},
    get: k => kv[k], set: (k, v) => { kv[k] = v; },
    async call(tool, args) {
      calls.push({ tool, args });
      const f = c.fixtures?.[tool]; if (f === undefined) return {};
      if (Array.isArray(f)) { const hit = f.find(x => !x.when || subset(x.when, args)); if (!hit) throw new Error(`fixture miss ${tool}`); return hit.response; }
      return f;
    },
  };
}

/** Run every case against handlers.js in dir. Money cases run 3 times and must repeat identically. */
export async function runChecks({ pid, dir, cases }) {
  cases ??= JSON.parse(fs.readFileSync(path.join(checksDir(pid), 'checks.json'), 'utf8'));
  const H = await import(pathToFileURL(path.join(dir, 'handlers.js')).href + '?t=' + Date.now());
  const results = [];
  for (const c of cases) {
    const reps = c.money ? 3 : 1; const seen = []; const fails = [];
    for (let i = 0; i < reps; i++) {
      const calls = []; let res;
      try { res = await Promise.race([H.deliver(mockCtx(c, calls), { request_id: 'chk-' + c.name, ...c.deliver }), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 20000))]); }
      catch (e) { fails.push('threw: ' + String(e.message).slice(0, 120)); break; }
      seen.push(JSON.stringify({ s: res?.status, calls }));
      if (i > 0) continue;
      const ex = c.expect ?? {};
      if (ex.status && res?.status !== ex.status) fails.push(`status ${res?.status} != ${ex.status}`);
      for (const w of ex.calls ?? []) { const n = calls.filter(k => k.tool === w.tool && subset(w.args ?? {}, k.args)).length; if (n < (w.count ?? 1)) fails.push(`missing call ${w.tool} ${JSON.stringify(w.args ?? {})}`); }
      for (const t of ex.no_calls ?? []) if (calls.some(k => k.tool === t)) fails.push(`forbidden call ${t}`);
      // Summary wording and rule-id mentions are advisory: the builder is never shown the checks, so wording cannot gate a release.
    }
    if (!fails.length && new Set(seen).size > 1) fails.push('not repeatable: identical input gave different decisions/calls');
    results.push({ name: c.name, rule: c.rule, money: !!c.money, ok: !fails.length, fails });
  }
  return results;
}
