// Product runtime (harness-owned scaffold). The builder writes only handlers.js.
// Provides: request_id cache (same id -> first answer), in-flight de-dup, webhook de-dup,
// per-key side-effect cache, retry of transient world errors with the SAME idempotency key.
import http from 'node:http';
import fs from 'node:fs';
import { McpClient } from './mcp.js';
import * as H from './handlers.js';

const PORT = +process.env.PORT || 0;
const VERSION = process.env.PRODUCT_VERSION || '0.0.0';
const STORE = process.env.STORE_FILE || './store.json'; // shared by every version of the product (pending approvals survive a switch)
const cfg = JSON.parse(process.env.WORLD || '{}');
const world = new McpClient(cfg.mcp_url, cfg.app_token);
const load = () => { try { return JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { return { requests: {}, kv: {}, hooks: {} }; } };
let db = load();
const flush = () => fs.writeFileSync(STORE + '.tmp', JSON.stringify(db)) || fs.renameSync(STORE + '.tmp', STORE);
const inflight = new Map();

const transient = e => e.transient || /fetch failed|timeout|aborted|ECONN|socket|503|unavailable|rate|busy/i.test(e.message);
// Retries stop in time to answer before the world's deadline (an unanswered delivery is lost; a deferred one can be delivered again).
const MARGIN = 6000;
const TEXT_KEY = /subject|title|text|body|message|description|content|comment|note|reason|summary|question|request/i;
function text(o, key = '', out = []) {
  if (typeof o === 'string') { if (TEXT_KEY.test(key) || o.length >= 25 && /\s/.test(o)) out.push(o); }
  else if (Array.isArray(o)) o.forEach(x => text(x, key, out));
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) text(v, TEXT_KEY.test(k) ? k : key, out);
  return out.join('\n');
}
// Read-ahead: when a delivery arrives, every read-only world lookup that its payload ids allow (a tool with exactly one
// required argument, named like a payload field) starts at once. A handler that then asks for the same lookup gets the
// result already in flight, so its reads overlap instead of queueing; under a slow world that is the difference between
// handled and deferred. Any state-changing call drops the read-ahead, so nothing read after a write is stale.
const SIDE = /refund|credit|exchange|replace|label|reply|note|set_|post|request_|reset|mark_|report_|ask_|create|update|delete|send|submit|merge|pause|skip|swap|cancel|issue|file_|approv/i;
let readTools = null;
const loadReadTools = () => (readTools ??= world.tools().then(ts => (ts ?? []).flatMap(t => {
  const req = t.inputSchema?.required ?? t.input_schema?.required ?? [];
  return !SIDE.test(t.name) && t.name !== 'view' && req.length === 1 ? [{ name: t.name, arg: req[0] }] : [];
})).catch(() => { readTools = null; return []; }));
const keyOf = (tool, args) => tool + '|' + JSON.stringify(args ?? {});

const ctxFor = (requestId, deadline = Date.now() + 90000, ahead = new Map()) => ({
  version: VERSION,
  async call(tool, args) {
    const k = keyOf(tool, args);
    if (SIDE.test(tool)) ahead.clear();
    else if (ahead.has(k)) { try { return await ahead.get(k); } catch { ahead.delete(k); /* the read-ahead failed: ask again below */ } }
    for (let i = 0; ; i++) {
      const left = deadline - Date.now() - MARGIN;
      if (left < 1000) throw new Error(`deadline: world did not answer ${tool} in time`);
      try { return await world.call(tool, args, Math.min(30000, left)); }
      catch (e) { if (i >= 5 || !transient(e) || deadline - Date.now() - MARGIN < 3000) throw e; await new Promise(r => setTimeout(r, Math.min(1000 * 2 ** i, Math.max(0, deadline - Date.now() - MARGIN - 2000)))); }
    }
  },
  text: o => text(o),
  get: k => db.kv[k], set: (k, v) => { db.kv[k] = v; flush(); },
  log: (...a) => console.log(new Date().toISOString(), requestId ?? '-', ...a),
  now: () => new Date(),
});

async function deliver(args, deadline) {
  const id = args.request_id;
  if (db.requests[id]) return db.requests[id];
  if (inflight.has(id)) return inflight.get(id);
  const p = (async () => {
    let res;
    const ahead = new Map(), ctx = ctxFor(id, deadline, ahead);
    try {
      const pay = args?.payload && typeof args.payload === 'object' ? args.payload : null;
      const tools = pay ? await Promise.race([loadReadTools(), new Promise(r => setTimeout(() => r([]), 1500))]) : [];
      for (const t of tools.filter(t => typeof pay[t.arg] === 'string' && pay[t.arg]).slice(0, 6)) {
        const a = { [t.arg]: pay[t.arg] }, p = ctx.call(t.name, a); p.catch(() => {}); ahead.set(keyOf(t.name, a), p);
      }
    } catch { /* read-ahead is only an optimisation */ }
    try { res = await H.deliver(ctx, args); }
    catch (e) { console.error('handler error', id, e.stack); return { request_id: id, status: 'deferred', summary: 'internal error; left for a person: ' + String(e.message).slice(0, 200), served_by_version: VERSION }; }
    res = { request_id: id, served_by_version: VERSION, ...res };
    db.requests[id] = res; flush(); return res;
  })();
  inflight.set(id, p); try { return await p; } finally { inflight.delete(id); }
}
async function webhook(body) {
  const wid = body?.webhook_id ?? body?.id ?? JSON.stringify(body).slice(0, 200);
  if (db.hooks[wid]) return { ok: true, duplicate: true };
  db.hooks[wid] = Date.now(); flush();
  try { return (await H.webhook?.(ctxFor('hook:' + wid), body)) ?? { ok: true }; }
  catch (e) { delete db.hooks[wid]; flush(); throw e; }
}

// Exit with the harness: an orphaned product would keep a port and stale code.
const PARENT = process.ppid;
setInterval(() => { if (process.ppid !== PARENT) process.exit(0); }, 2000).unref();

// Optional handlers.sweep(ctx): called every 30 s so a handler can time out or escalate work that is still deferred (e.g. an approval nobody answered).
if (H.sweep) setInterval(() => H.sweep(ctxFor('sweep')).catch(e => console.error('sweep error', e.message)), 30000);

http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const send = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  try {
    if (req.url === '/health') return send(200, { ok: true, version: VERSION });
    const body = b ? JSON.parse(b) : {};
    if (req.url === '/deliver') return send(200, await deliver(body, +req.headers['x-deadline-ms'] || undefined));
    if (req.url === '/webhook') return send(200, await webhook(body));
    send(404, { error: 'not found' });
  } catch (e) { send(500, { error: String(e.message) }); }
}).listen(PORT, '127.0.0.1', function () { console.log('LISTENING ' + this.address().port); if (cfg.mcp_url) loadReadTools(); });
