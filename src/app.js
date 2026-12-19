// Front door: the Factory contract v1 tools. Orders -> discovery -> mold -> build -> gate -> deploy -> serve.
import fs from 'node:fs';
import path from 'node:path';
import { McpClient } from './mcp.js';
import { interview, makeMold } from './discover.js';
import { initProduct, openIssue, buildVersion, productDir } from './build.js';
import * as deploy from './deploy.js';
import { askJson, ledger } from './llm.js';
import { mode, setMode, listModes, currentModeName } from './modes.js';
import { ROOT, OUT, WORK } from './paths.js';
import { remember, recall, changedRuleIds } from './memory.js';

fs.mkdirSync(path.join(OUT, 'data'), { recursive: true }); fs.mkdirSync(WORK, { recursive: true });
const DATA = path.join(WORK, 'state'); fs.mkdirSync(DATA, { recursive: true });
const STATE = path.join(DATA, 'state.json');
export const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { orders: {}, products: {} };
export const save = () => { fs.writeFileSync(STATE + '.tmp', JSON.stringify(state)); fs.renameSync(STATE + '.tmp', STATE); };
export const log = (...a) => { const s = `${new Date().toISOString()} ${a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')}`; console.log(s.slice(0, 500)); fs.appendFileSync(path.join(DATA, 'app.log'), s + '\n'); };
const clients = {};
const wclient = o => { const k = o.world.mcp_url + o.world.factory_token; return clients[k] ??= new McpClient(o.world.mcp_url, o.world.factory_token); };
const slug = s => String(s || 'product').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const SIDE = /refund|credit|exchange|replace|label|reply|note|set_|post|request_|reset|mark_|report_|ask_|create|update|delete|send|submit/i;

async function sampleTools(w, tools) {
  // Read-only tools only. Pass 1: tools with no required args. Pass 2: tools whose required args are all id-like, using ids found in pass-1 results.
  const out = {}; const req = t => t.inputSchema?.required ?? t.input_schema?.required ?? [];
  const safe = t => !SIDE.test(t.name) && t.name !== 'view';
  for (const t of tools.filter(t => safe(t) && !req(t).length)) { try { out[t.name] = await w.call(t.name, {}); } catch (e) { out[t.name] = { error: String(e.message).slice(0, 200) }; } }
  const ids = new Set(); const scan = (v, d = 0) => { if (d > 4 || v == null) return; if (Array.isArray(v)) v.slice(0, 3).forEach(x => typeof x === 'string' && x.length < 40 ? ids.add(x) : scan(x, d + 1)); else if (typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (/(^|_)id$/i.test(k) && typeof x === 'string' && x.length < 40) ids.add(x); else scan(x, d + 1); } };
  Object.values(out).forEach(v => scan(v)); let budget = 12;
  for (const t of tools.filter(t => safe(t) && req(t).length === 1 && /id$/i.test(req(t)[0]) && !out[t.name])) {
    for (const id of [...ids].slice(0, 2)) { if (budget-- <= 0) return out; try { (out[t.name] ??= []).push(await w.call(t.name, { [req(t)[0]]: id })); } catch (e) { /* wrong kind of id for this tool; try the next */ } }
  }
  return out;
}

// Live sampling: read-only calls on the live world using ids seen in real deliveries, so builders and examiners see real record shapes.
async function sampleLive(prod, tools) {
  const out = {}; const seen = prod.seen ?? []; if (!seen.length) return out; const c = new McpClient(prod.world.mcp_url, prod.world.app_token); let budget = 14;
  for (const t of tools) {
    const req = t.inputSchema?.required ?? t.input_schema?.required ?? []; if (SIDE.test(t.name) || t.name === 'view' || req.length !== 1) continue;
    const arg = req[0]; const vals = [...new Set(seen.map(p => p[arg]).filter(Boolean))].slice(0, 2);
    for (const v of vals) { if (budget-- <= 0) return out; try { const r = await c.call(t.name, { [arg]: v }); (out[t.name] ??= []).push(r); } catch { /* wrong tool for this id, or the world did not answer */ } }
  }
  return out;
}

// A sample that is missing, empty or an error is replaced by the remembered real one.
const emptyish = v => v == null || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && 'error' in v && Object.keys(v).length === 1);
const mergeSamples = (fresh, mem) => { const out = { ...fresh }; for (const [k, v] of Object.entries(mem ?? {})) if (emptyish(out[k]) && !emptyish(v)) out[k] = v; return out; };

// Releases are the source of RELEASES.md.
function recordRelease(rel) {
  fs.appendFileSync(path.join(OUT, 'releases.jsonl'), JSON.stringify(rel) + '\n');
  const rows = fs.readFileSync(path.join(OUT, 'releases.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  fs.writeFileSync(path.join(OUT, 'RELEASES.md'), '# Releases\n\nGenerated from releases.jsonl by the harness. One row per release.\n\n| product | version | commit | time (UTC) | Sim Hours run | issue | gate | pushed to git remote |\n|---|---|---|---|---|---|---|---|\n' + rows.map(r => `| ${r.product} | ${r.version} | ${r.commit} | ${r.at} | ${r.run} | #${r.issue} | ${r.gate.verdict} ${r.gate.passed}/${r.gate.total} (rounds ${r.gate.rounds}) | ${r.pushed} |`).join('\n') + '\n');
}

async function buildOrder(o) {
  const rec = state.orders[o.order_id];
  const set = (s, note) => { rec.state = s; rec.note = note; save(); };
  const w = { call: async (tool, args) => { for (let i = 0; ; i++) { try { return await wclient(o).call(tool, args); } catch (e) { if (i >= 4 || !/fetch failed|timeout|aborted|ECONN|socket|503|unavailable/i.test(e.message)) throw e; log('factory retry', tool, i + 1); delete clients[o.world.mcp_url + o.world.factory_token]; await new Promise(r => setTimeout(r, 2000 * 2 ** i)); } } } };
  w.tools = async () => { for (let i = 0; ; i++) { try { return await wclient(o).tools(); } catch (e) { if (i >= 4) throw e; log('factory retry tools', i + 1); delete clients[o.world.mcp_url + o.world.factory_token]; await new Promise(r => setTimeout(r, 2000 * 2 ** i)); } } };
  const run = o.run_id ?? o.order_id;
  try {
    set('discovering', 'reading brief');
    if (o.kind === 'new_product') {
      const tools = await w.tools(); const view = await w.call('view');
      const pid = slug(o.product_id ?? o.client_name ?? 'product');
      const prod = state.products[pid] ??= { id: pid, version: null, world: null, issue: 0, run };
      prod.world = { mcp_url: o.world.mcp_url, app_token: o.world.app_token, webhook_secret: o.world.webhook_secret };
      rec.product_id = pid; save();
      const mem = recall(pid);
      if (mem) { log('memory', pid, 'from run', mem.meta?.run, 'version', mem.meta?.version, 'handlers', !!mem.handlers, 'transcript', mem.transcript.length); ledger({ kind: 'memory_recall', product: pid, run, from_run: mem.meta?.run, from_version: mem.meta?.version, handlers: !!mem.handlers, transcript: mem.transcript.length, samples: Object.keys(mem.samples).length }); }
      const samples = mergeSamples(prod.samples ?? await sampleTools(w, tools), mem?.samples); prod.samples = samples; prod.tools = tools; save();
      let convo = null;
      if (!prod.mold) {
      convo = await interview({ view: { ...view, request: o.request_text }, callPerson: (id, q) => w.call('ask_person', { persona_id: id, question: q }), product: pid, run: o.order_id, ledgerRun: run, log, prior: mem?.transcript ?? [] });
      set('building', 'writing the mold');
      const mold = await makeMold({ view: { request: o.request_text, ...view }, convo, product: pid, run: o.order_id, tools, priorMold: mem?.mold ?? null });
      prod.mold = mold; save();
      }
      const mold = prod.mold;
      const dir = initProduct(pid, mold, run); prod.issue += 1;
      openIssue(dir, prod.issue, `Build ${pid} from mold`, `Implement the product described in MOLD.json for order ${o.order_id}.\n\nClient request:\n${o.request_text}`, run);
      const version = '1.0.0';
      // A product built in an earlier run starts from that run's live code (hotfixes included) instead of from nothing;
      // the earlier checks are kept for rules whose text did not change. If most rules changed, the checks are written afresh.
      let reuse = {};
      if (mem?.handlers) {
        const changed = changedRuleIds(mem.mold, mold), total = (mold.rules ?? []).length + (mold.defaults ?? []).length;
        const keepChecks = mem.checks?.length && changed.length <= Math.max(3, total / 2);
        if (keepChecks) { fs.mkdirSync(path.join(WORK, 'checks', pid), { recursive: true }); fs.writeFileSync(path.join(WORK, 'checks', pid, 'checks.json'), JSON.stringify(mem.checks, null, 1)); }
        reuse = { prev: mem.handlers, changedRules: keepChecks ? changed : [], changeText: `REBUILD for a new run of the same product. The current handlers.js is the previous run's live code, proven against this world's real tools and records (keep those tool names, argument names and data handling). Change it only where the new mold differs: ${changed.length ? changed.join(', ') : 'no rule text changed'}.${mem.notes ? `\nLessons from the previous run:\n${mem.notes.slice(0, 3000)}` : ''}` };
        ledger({ kind: 'memory_rebuild', product: pid, run, version, changed_rules: changed, kept_checks: keepChecks ? mem.checks.length : 0 });
      }
      const r = await buildVersion({ pid, mold, tools, samples, run, issue: prod.issue, version, onStage: set, ...reuse });
      set('deploying', 'starting ' + version);
      await deploy.start(pid, version, prod.world); deploy.switchTo(pid, version);
      prod.version = version; prod.samples = samples; prod.tools = tools; save();
      const rel = await w.call('mark_build_complete', { order_id: o.order_id, release: { version, product_id: pid, notes: `gate ${r.gate.verdict} ${r.gate.passed}/${r.gate.total}; commit ${r.commit}` } });
      recordRelease({ product: pid, version, commit: r.commit, at: new Date().toISOString(), run, issue: prod.issue, gate: r.gate, pushed: r.pushed });
      log('build complete', rel); set('live', 'release ' + version);
      try { remember(pid, { mold, samples: prod.samples, convo, version, run, note: `release ${version} gate ${r.gate.verdict} ${r.gate.passed}/${r.gate.total}` }); } catch (e) { log('memory save failed', e.message); }
    } else {
      const pid = slug(o.product_id ?? Object.keys(state.products)[0]); const prod = state.products[pid]; if (!prod) throw new Error('unknown product ' + pid);
      set('building', 'updating the mold');
      const t0 = Date.now();
      const newMold = (await askJson({ stage: 'change', agent: mode(true).change, product: pid, run, maxTokens: 12000, system: 'You amend a product specification for a change order. Reply with JSON only.', prompt: `Current mold:\n${JSON.stringify(prod.mold)}\n\nChange order from the client:\n"${o.request_text}"\n\nReturn the full updated mold JSON. Change only what the order changes (numbers, windows, limits, bonuses); keep all other rules and ids. Add a "changes" array: [{"rule":"id","from":"...","to":"...","effective":"when it applies (new requests only? requests already pending?)","reason":"..."}].` }));
      prod.mold = newMold; fs.mkdirSync(path.join(OUT, 'conversations'), { recursive: true });
      fs.writeFileSync(path.join(OUT, 'conversations', `${pid}-${o.order_id}.change.json`), JSON.stringify({ request: o.request_text, mold: newMold }, null, 1));
      const [maj, min] = prod.version.split('.').map(Number); const version = `${maj}.${min + 1}.0`;
      prod.issue += 1; openIssue(productDir(pid), prod.issue, `Change order: ${o.request_text.slice(0, 60)}`, `Change order ${o.order_id}:\n${o.request_text}`, run);
      const prev = fs.readFileSync(path.join(productDir(pid), 'handlers.js'), 'utf8');
      const live = await sampleLive(prod, prod.tools).catch(() => ({})); if (Object.keys(live).length) { prod.samples = { ...prod.samples, ...live }; save(); log('live samples', Object.keys(live).join(',')); }
      const r = await buildVersion({ pid, mold: newMold, tools: prod.tools, samples: prod.samples, run, issue: prod.issue, version, prev, changeText: o.request_text, changedRules: (newMold.changes ?? []).map(c => c.rule), onStage: set });
      set('deploying', 'switching to ' + version);
      await deploy.start(pid, version, prod.world); const old = deploy.switchTo(pid, version); prod.version = version; save();
      const rep = await w.call('report_change_live', { order_id: o.order_id, version });
      recordRelease({ product: pid, version, commit: r.commit, at: new Date().toISOString(), run, issue: prod.issue, gate: r.gate, pushed: r.pushed });
      log('change live', version, 'replacing', old, rep, 'in', Date.now() - t0, 'ms'); set('live', 'release ' + version);
      try { remember(pid, { mold: newMold, samples: prod.samples, version, run, note: `change ${version} gate ${r.gate.verdict} ${r.gate.passed}/${r.gate.total}` }); } catch (e) { log('memory save failed', e.message); }
    }
  } catch (e) { log('build failed', e.stack || e.message); set('failed', String(e.message).slice(0, 200)); }
}

function logDelivery(run, row) { fs.mkdirSync(path.join(OUT, 'deliveries'), { recursive: true }); fs.appendFileSync(path.join(OUT, 'deliveries', `${run}.jsonl`), JSON.stringify(row) + '\n'); }
let currentRun = null;

export async function handleTool(tool, a, item = {}) {
  if (tool === 'describe') return { contract_version: '1', name: 'delivery-harness', version: '0.2.0' };
  if (tool === 'submit_order') {
    if (state.orders[a.order_id]) return { accepted: true, product_id: state.orders[a.order_id].product_id ?? slug(a.product_id ?? a.client_name) };
    state.orders[a.order_id] = { state: 'queued', kind: a.kind, run: a.run_id }; currentRun = a.run_id ?? currentRun; save();
    fs.mkdirSync(path.join(DATA, 'private'), { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(DATA, 'private', a.order_id.replace(/\W/g, '') + '.json'), JSON.stringify(a), { mode: 0o600 });
    log('order', a.order_id, a.kind, (a.request_text || '').slice(0, 120));
    setImmediate(() => buildOrder(a));
    return { accepted: true, product_id: a.product_id ?? slug(a.client_name) };
  }
  if (tool === 'order_status') { const r = state.orders[a.order_id]; if (!r) return { state: 'failed', note: 'unknown order' }; const p = state.products[r.product_id ?? Object.keys(state.products)[0]]; return { state: r.state, note: r.note, ...(r.state === 'live' && p ? { release: p.version } : {}) }; }
  if (tool === 'deliver') {
    const pid = slug(a.product_id ?? Object.keys(state.products)[0]); const t0 = Date.now(); const run = currentRun ?? 'run';
    let res;
    try { res = await deploy.send(pid, '/deliver', a, undefined, Date.parse(item.deadline ?? '') || item.deadline_ms || Date.now() + 55000); }
    catch (e) { log('deliver error', a.request_id, e.message); res = { request_id: a.request_id, status: 'deferred', served_by_version: state.products[pid]?.version ?? '0.0.0', summary: 'front door could not reach the product: ' + e.message.slice(0, 150) }; }
    try { const pr = state.products[pid]; if (pr && a.payload && Object.keys(a.payload).length) { const seen = (pr.seen ??= []); if (seen.length < 12) { seen.push(a.payload); save(); }
      // Once a few real deliveries are in, read their real records (read-only) and keep them for the next build and the next run.
      if (seen.length >= 6 && !pr.liveSampled && pr.tools) { pr.liveSampled = true; save(); sampleLive(pr, pr.tools).then(live => { if (!Object.keys(live).length) return; pr.samples = { ...pr.samples, ...live }; save(); remember(pid, { mold: pr.mold, samples: live, version: pr.version, run, note: 'live samples ' + Object.keys(live).join(',') }); log('live samples', Object.keys(live).join(',')); }).catch(e => log('live sampling failed', e.message)); } } } catch {}
    logDelivery(run, { request_id: a.request_id, kind: a.kind, version: res.served_by_version, status: res.status, at: new Date(t0).toISOString(), ms: Date.now() - t0 });
    return res;
  }
  if (tool === '__mode') { if (a?.mode) setMode(a.mode); return { mode: currentModeName(), available: listModes() }; }
  if (tool === '__webhook') { const pid = slug(a?.product_id ?? a?.data?.product_id ?? '') in state.products ? slug(a.product_id ?? a.data?.product_id) : Object.keys(state.products).find(k => state.products[k].version) ?? Object.keys(state.products)[0]; try { return await deploy.send(pid, '/webhook', a); } catch (e) { log('webhook error', e.message); throw e; } }
  return { error: 'unknown tool ' + tool };
}

// Crash recovery: restart live products and resume unfinished builds.
export async function resume() {
  for (const p of Object.values(state.products)) if (p.version && p.world) { try { await deploy.start(p.id, p.version, p.world); deploy.switchTo(p.id, p.version); log('restarted', p.id, p.version); } catch (e) { log('restart failed', p.id, e.message); } }
  for (const [id, r] of Object.entries(state.orders)) {
    if (['live', 'failed'].includes(r.state)) continue;
    const f = path.join(DATA, 'private', id.replace(/\W/g, '') + '.json');
    if (fs.existsSync(f)) { log('resuming order', id); buildOrder(JSON.parse(fs.readFileSync(f, 'utf8'))); }
  }
}
