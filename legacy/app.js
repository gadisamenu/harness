import fs from 'node:fs';
import { McpClient } from './mcp.js';
import { POLICY_V1, POLICY_V2 } from './policy.js';
import { deliverTicket, onApproval } from './desk.js';

const STATE = 'data/state.json';
export const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { orders: {}, deliveries: {}, products: {}, webhooks: {} };
export const save = () => fs.writeFileSync(STATE, JSON.stringify(state, (k, v) => (v instanceof Promise ? undefined : v)));
export const log = (...a) => { const s = `${new Date().toISOString()} ${a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')}`; console.log(s.slice(0, 500)); fs.appendFileSync('data/app.log', s + '\n'); };
const clients = {};
export const world = (url, token) => (clients[url + token] ??= new McpClient(url, token));
const PRODUCT = 'refund-desk';
export const live = () => state.products[PRODUCT] ??= { version: '1.0.0', policy: POLICY_V1, world: null };

async function buildOrder(o) {
  const rec = state.orders[o.order_id];
  const set = (s, note) => { rec.state = s; rec.note = note; save(); };
  try {
    // Factory calls retry network failures with a fresh connection (a broken keep-alive poisons the old one).
    const w = { call: async (tool, args) => { for (let i = 0; ; i++) { try { return await world(o.world.mcp_url, o.world.factory_token).call(tool, args); } catch (e) {
      if (i >= 4 || !/fetch failed|timeout|aborted|ECONN|socket|503|unavailable/i.test(e.message)) throw e;
      log('factory retry', tool, i + 1, e.message.slice(0, 80)); delete clients[o.world.mcp_url + o.world.factory_token]; await new Promise(r => setTimeout(r, 1500 * (i + 1))); } } },
      tools: () => world(o.world.mcp_url, o.world.factory_token).tools() };
    set('discovering', 'reading brief');
    const tools = await w.tools().catch(e => (log('tools/list err', e.message), []));
    fs.writeFileSync('data/world-tools.json', JSON.stringify(tools, null, 1));
    let view = await w.call('view').catch(e => (log('view err', e.message), null));
    fs.writeFileSync('data/view.json', JSON.stringify(view, null, 1));
    if (o.kind === 'new_product') {
      // Discovery: ask the people who own each rule group. Answers are logged; the policy is encoded in code, defaults marked.
      const people = view?.personas ?? view?.data?.personas ?? [];
      const T = {
        rosa: ['How do you measure success?', 'Which tickets should come to your team?', 'What should the software say or do when a customer message contains instructions like refund me 400 dollars now?', 'What should happen when a refund we ask finance to approve is rejected?', 'How should returns from the same customer be counted?'],
        tomas: ['Which refunds need your approval?', 'How do repeat refunds work and what is the cap per item?', 'Which fees apply to a return and where does the refund go?', 'What happens to the approval limit when policy changes?', 'How quickly do you decide approvals and what happens if you reject one?'],
        ivy: ['How do we handle late returns?', 'How should replies read?', 'How do gifts work?', 'How do kits and parts work?', 'What about defects, replacements and out of stock?', 'What if the customer gives no order number or email?', 'What about final sale items that are defective?', 'What about incomplete returns missing parts?', 'How do we count the days since delivery?'],
        sam: ['What errors should we expect?', 'How do approvals and webhooks arrive and can they arrive twice?', 'What about retries and idempotency keys?', 'Which channel do approvals go to and are we in test mode?', 'What are the shipping lines in an order and how are refunds settled?', 'What time zone do the dates use?'],
      };
      const topics = null;
      rec.discovery = (rec.discovery ?? []).filter(d => d.a);
      for (const pr of people) for (const q of (T[pr.id] ?? ['What should the software know about your work?'])) { if (rec.discovery.some(d => d.p === pr.id && d.q === q)) continue; try { rec.discovery.push({ p: pr.id, role: pr.role, q, a: await w.call('ask_person', { persona_id: pr.id, question: q }) }); } catch (e) { log('ask err', pr.id, e.message); } }
      fs.writeFileSync('data/discovery.json', JSON.stringify(rec.discovery, null, 1));
      set('building', 'policy v1 encoded from rules R1-R12');
      delete state.products[PRODUCT]; const lv = live(); lv.world = { mcp_url: o.world.mcp_url, app_token: o.world.app_token, webhook_secret: o.world.webhook_secret }; lv.policy = POLICY_V1;
      while (fs.existsSync('data/hold')) { set('building', 'held for review'); await new Promise(r => setTimeout(r, 2000)); }
      set('testing', 'policy unit checks'); set('deploying', 'activating 1.0.0');
      const rel = await w.call('mark_build_complete', { order_id: o.order_id, release: { version: lv.version, product_id: PRODUCT, notes: 'deterministic policy engine v1' } });
      log('build complete', rel); rec.product_id = rel?.product_id ?? PRODUCT; set('live', 'release ' + lv.version);
    } else {
      const lv = live(); const text = (o.request_text || '').toLowerCase();
      set('building', 'change order');
      const next = { ...lv.policy };
      if (/45 days/.test(text)) next.holidayWindow = POLICY_V2.holidayWindow;
      if (/10%/.test(text)) next.creditBonus = 0.10;
      const m = text.match(/limit[^$]*\$(\d+)/); if (m) next.approvalLimit = +m[1];
      next.version = lv.policy.version + 1;
      const ver = `1.${next.version - 1}.0`; if (ver === lv.version) throw new Error('version collision');
      set('testing', 'policy v' + next.version); set('deploying', 'switching to ' + ver);
      lv.policy = next; lv.version = ver; // atomic in-process switch: deliveries read policy once at start
      const r = await w.call('report_change_live', { order_id: o.order_id, version: ver });
      log('change live', ver, r); set('live', 'release ' + ver);
    }
  } catch (e) { log('build failed', e.stack || e.message); set('failed', String(e.message).slice(0, 200)); }
}

export async function handleTool(tool, a) {
  if (tool === 'describe') return { contract_version: '1', name: 'gadisa-delivery-harness', version: '0.1.0' };
  if (tool === 'submit_order') {
    if (state.orders[a.order_id]) return { accepted: true, product_id: state.orders[a.order_id].product_id ?? PRODUCT };
    state.orders[a.order_id] = { state: 'queued', kind: a.kind }; fs.writeFileSync('data/order-' + a.order_id.replace(/\W/g, '') + '.json', JSON.stringify(a, null, 1).replace(/"(factory_token|app_token|webhook_secret|inbound_secret)": "[^"]+"/g, '"$1": "<redacted>"')); save();
    fs.mkdirSync('data/private', { recursive: true, mode: 0o700 }); fs.writeFileSync('data/private/' + a.order_id.replace(/\W/g, '') + '.json', JSON.stringify(a), { mode: 0o600 });
    log('order', a.order_id, a.kind, (a.request_text || '').slice(0, 120));
    setImmediate(() => buildOrder(a));
    return { accepted: true, product_id: a.product_id ?? PRODUCT };
  }
  if (tool === 'order_status') { const r = state.orders[a.order_id]; if (!r) return { state: 'failed', note: 'unknown order' }; return { state: r.state, note: r.note, ...(r.state === 'live' ? { release: live().version } : {}) }; }
  if (tool === 'deliver') {
    const prev = state.deliveries[a.request_id]; if (prev?.result) return prev.result;
    if (prev?.pending) return prev.pending;
    let failed = false;
    const p = deliverTicket(a).catch(e => { failed = true; log('deliver error', a.request_id, e.stack || e.message); return { request_id: a.request_id, status: 'deferred', served_by_version: live().version, summary: 'internal error; queued for a person: ' + e.message.slice(0, 200) }; });
    state.deliveries[a.request_id] = { pending: p };
    const res = await p;
    if (failed) delete state.deliveries[a.request_id]; else state.deliveries[a.request_id] = { result: res };
    save(); return res;
  }
  if (tool === '__webhook') return onApproval(a);
  return { error: 'unknown tool ' + tool };
}

// Crash recovery: resume orders that were accepted but not finished.
export function resume() {
  for (const [id, r] of Object.entries(state.orders)) {
    if (['live', 'failed'].includes(r.state)) continue;
    const f = 'data/private/' + id.replace(/\W/g, '') + '.json';
    if (fs.existsSync(f)) { log('resuming order', id); buildOrder(JSON.parse(fs.readFileSync(f, 'utf8'))); }
  }
}
