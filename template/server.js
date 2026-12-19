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

const transient = e => /fetch failed|timeout|aborted|ECONN|socket|503|unavailable|rate/i.test(e.message);
const ctxFor = (requestId) => ({
  version: VERSION,
  async call(tool, args) { for (let i = 0; ; i++) { try { return await world.call(tool, args); } catch (e) { if (i >= 5 || !transient(e)) throw e; await new Promise(r => setTimeout(r, 2000 * 2 ** i)); } } },
  get: k => db.kv[k], set: (k, v) => { db.kv[k] = v; flush(); },
  log: (...a) => console.log(new Date().toISOString(), requestId ?? '-', ...a),
  now: () => new Date(),
});

async function deliver(args) {
  const id = args.request_id;
  if (db.requests[id]) return db.requests[id];
  if (inflight.has(id)) return inflight.get(id);
  const p = (async () => {
    let res;
    try { res = await H.deliver(ctxFor(id), args); }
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

// Optional handlers.sweep(ctx): called every 30 s so a handler can time out or escalate work that is still deferred (e.g. an approval nobody answered).
if (H.sweep) setInterval(() => H.sweep(ctxFor('sweep')).catch(e => console.error('sweep error', e.message)), 30000);

http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const send = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  try {
    if (req.url === '/health') return send(200, { ok: true, version: VERSION });
    const body = b ? JSON.parse(b) : {};
    if (req.url === '/deliver') return send(200, await deliver(body));
    if (req.url === '/webhook') return send(200, await webhook(body));
    send(404, { error: 'not found' });
  } catch (e) { send(500, { error: String(e.message) }); }
}).listen(PORT, '127.0.0.1', function () { console.log('LISTENING ' + this.address().port); });
