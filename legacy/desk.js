// The refund desk: executes policy decisions against the live services. Money math lives in policy.js (deterministic).
import { state, save, log, world, live } from './app.js';
import { decide, daysBetween, classify } from './policy.js';

const SIGN = '\n\nHalden Trail Support';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const money = c => '$' + (c / 100).toFixed(2);
// Deep-find the first value whose key matches re.
export function dig(o, re, depth = 0) {
  if (o == null || typeof o !== 'object' || depth > 5) return undefined;
  for (const [k, v] of Object.entries(o)) if (re.test(k) && v !== null && typeof v !== 'object') return v;
  for (const v of Object.values(o)) { const r = dig(v, re, depth + 1); if (r !== undefined) return r; }
  return undefined;
}
const W = () => { const w = live().world; return world(w.mcp_url, w.app_token); };
// Every call retries transient errors (503 etc.) with the same arguments, hence the same idempotency key.
async function call(tool, args, tries = 6) {
  for (let i = 0; ; i++) {
    try { return await W().call(tool, args); }
    catch (e) {
      const m = String(e.message);
      const transient = /503|service_unavailable|unavailable|timeout|timed out|fetch failed|ECONN|brownout|429|rate/i.test(m);
      if (!transient || i >= tries) throw e;
      log('retry', tool, i + 1, m.slice(0, 120)); await sleep(800 * (i + 1));
    }
  }
}
const asCents = (v, key = '') => v == null ? 0 : (/cent|minor/i.test(key) || Number.isInteger(+v) ? Math.round(+v) : Math.round(+v * 100));

export function readOrder(raw) {
  const o = raw.order ?? raw;
  const lr = o.lines ?? o.items ?? o.line_items ?? []; const linesRaw = Array.isArray(lr) ? lr : Object.values(lr);
  const isShip = l => /^ship/i.test(String(l.line_id ?? l.id ?? '')) || /^shipping$/i.test(String(l.sku ?? ''));
  const shipLine = linesRaw.find(isShip);
  const lines = linesRaw.filter(l => !isShip(l)).map(l => ({
    id: String(l.line_id ?? l.id ?? l.sku),
    name: String(l.name ?? l.title ?? l.product ?? l.sku ?? ''),
    paid: asCents(dig(l, /^(price_paid|paid|amount_paid|price)/i)),
    refunded: asCents(dig(l, /^refunded/i)) + asCents(dig(l, /^credited/i)),
    final_sale: !!dig(l, /final/i),
    kit_parts: (Array.isArray(l.parts) ? l.parts : Object.values(l.parts ?? l.kit_parts ?? {})).map(p => ({ name: String(p.name ?? p.sku ?? p.part_id ?? p.id ?? ''), sku: p.sku, list: asCents(dig(p, /list/i)) })),
    raw: l,
  }));
  return {
    email: String(dig(o, /email/i) ?? '').toLowerCase(), gift: !!dig(o, /gift/i),
    delivered: String(dig(o, /deliver/i) ?? '').slice(0, 10), ship: shipLine ? asCents(shipLine.remaining ?? shipLine.paid) : asCents(dig(o, /ship.*(fee|cost|paid)/i)), shipLineId: shipLine ? String(shipLine.line_id ?? shipLine.id) : null,
    dispute: ![undefined, false, 'none', 'closed', 'no', 0, ''].includes(dig(o, /dispute/i)), lines,
  };
}
export function pickLine(order, text, p) {
  const t = text.toLowerCase();
  const scored = order.lines.map(l => ({ l, s: l.name.toLowerCase().split(/\W+/).filter(w => w.length > 2 && t.includes(w)).length + (l.kit_parts.some(x => x.name && t.includes(x.name.toLowerCase().split(/\W+/)[0])) ? 1 : 0) }));
  scored.sort((a, b) => b.s - a.s);
  return order.lines.length === 1 || scored[0].s > (scored[1]?.s ?? -1) ? scored[0]?.l : null;
}
export function pickPart(line, text) {
  if (!line.kit_parts.length) return null;
  // Drop clauses about parts being kept, then look for the part being sent back.
  const t = text.toLowerCase().replace(/\b(keep|keeping|kept|keeps|still (have|using|use)|not (returning|sending back))\b[^.,;!?]*/g, ' ');
  const hit = line.kit_parts.filter(p => p.name && new RegExp('\\b' + p.name.toLowerCase().replace(/[^a-z0-9 ]/g, '') + 's?\\b').test(t));
  return hit.length === 1 ? hit[0] : null;
}

const reply = (ticket, text, key) => call('helpdesk_reply', { ticket_id: ticket, text: text + SIGN, idempotency_key: key });
const status = (ticket, st, key) => call('helpdesk_set_status', { ticket_id: ticket, status: st, idempotency_key: key });
const note = (ticket, text, key) => call('helpdesk_note', { ticket_id: ticket, text, idempotency_key: key });

async function handoff(tid, why, clause) {
  await note(tid, `Handed to a person (${clause}): ${why}. No refund decision made.`, `note-${tid}-handoff`);
  await status(tid, 'with_person', `st-${tid}-handoff`);
  return { status: 'handled', summary: `Handed to a person: ${why} (${clause}).` };
}

async function pay(rec) { // idempotent money moves; key derived from ticket+line+kind
  for (const p of rec.parts) {
    const base = { order_id: rec.order_id, line_id: p.line_id, amount: p.amount, reason: rec.reason, idempotency_key: `${rec.key}-${p.line_id}` };
    if (rec.kind === 'credit') await call('payments_credit', { ...base, customer: rec.customer });
    else await call('payments_refund', base);
  }
}

export async function deliverTicket(a) {
  const base = { request_id: a.request_id, served_by_version: live().version };
  const policy = live().policy; // read once: a delivery follows one policy version end to end
  if (!a.kind.startsWith('ticket.')) { log('non-ticket delivery', a.kind); return { ...base, status: 'handled', summary: `No action needed for ${a.kind}.` }; }
  const tid = a.payload.ticket_id;
  // A ticket already decided (e.g. re-sent under a new request id) gets the same answer and no new side effects.
  state.tickets ??= {};
  if (state.tickets[tid]) { log('repeat ticket', tid); return { ...base, ...state.tickets[tid], served_by_version: state.tickets[tid].served_by_version ?? base.served_by_version }; }
  const res = await decideTicket(a, base, policy, tid);
  if (res.status !== 'rejected') { state.tickets[tid] = { status: res.status, summary: res.summary, served_by_version: res.served_by_version }; save(); }
  return res;
}

async function decideTicket(a, base, policy, tid) {
  const traw = await call('helpdesk_get_ticket', { ticket_id: tid });
  log('TICKET', tid, traw);
  const t = traw.ticket ?? traw;
  const text = [t.subject, t.body, t.text, t.message, ...(t.messages ?? []).map(m => m.text ?? m.body)].filter(Boolean).join('\n');
  const email = String(dig(t, /email/i) ?? '').toLowerCase();
  let orderId = a.payload.order_id || null;
  if (!orderId) { const m = text.match(/\b([A-Z]{1,5}-?\d{3,})\b/); if (m) orderId = m[1]; }
  let rawOrder = null;
  if (orderId) rawOrder = await call('payments_get_order', { order_id: orderId }).catch(e => (log('order lookup', orderId, e.message), null));
  if (!rawOrder && email) {
    const f = await call('payments_find_orders', { query: email }).catch(() => null);
    const ids = f?.order_ids ?? [];
    if (ids.length === 1) { orderId = ids[0]; rawOrder = await call('payments_get_order', { order_id: orderId }); }
  }
  if (!rawOrder) { // R9: ask, take no other action
    await reply(tid, 'Thanks for getting in touch. To start your return we need your order number, or the email address on the order. Please reply with one of them (R9).', `rp-${tid}-ask`);
    await status(tid, 'waiting_on_customer', `st-${tid}-ask`);
    return { ...base, status: 'handled', summary: 'R9: asked the customer for an order number or email.' };
  }
  log('ORDER', orderId, rawOrder);
  const order = readOrder(rawOrder);
  const c = classify(text);
  if (c.injury || c.legal) return { ...base, ...await handoff(tid, c.injury ? 'injury or safety incident' : 'legal threat', 'R11') };
  const cust = String(t.customer ?? rawOrder.order?.customer ?? rawOrder.customer ?? order.email ?? email);
  const rr = await call('helpdesk_customer_returns', { customer: cust, days: 90 }).catch(() => ({ count: 0 }));
  const nret = rr.count ?? rr.returns?.length ?? 0;
  const line = pickLine(order, text);
  if (!line) return { ...base, ...await handoff(tid, 'could not tell which item is being returned', 'R11') };
  const part = line.kit_parts.length ? pickPart(line, text) : null;
  if (line.kit_parts.length && !part) return { ...base, ...await handoff(tid, 'kit part unclear', 'R12') };
  const D = x => x / 100;
  const eastern = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(a.virtual_now));
  const plan = decide({
    order: { delivered_at: order.delivered, shipping_fee: D(order.ship), gift: order.gift, open_dispute: order.dispute },
    line: { paid: D(line.paid), refunded: D(line.refunded), final_sale: line.final_sale, kit_parts: line.kit_parts.map(p => ({ ...p, list_price: D(p.list) })) },
    part: part && { ...part, list_price: D(part.list) }, ticketText: text, customerReturns90: nret, now: eastern, policy,
  });
  log('PLAN', tid, plan);
  const key = k => `${k}-${tid}-${line.id}`;
  const lim = plan.limit * 100;
  const sum = s => ({ ...base, status: 'handled', summary: s });
  const refs = (plan.clauses || []).join(', ');
  switch (plan.action) {
    case 'handoff': return { ...base, ...await handoff(tid, plan.reason, plan.clause) };
    case 'decline':
      await reply(tid, `Thanks for contacting us. We can't accept this return: ${plan.reason} (${plan.clause}).`, key('rp'));
      await status(tid, 'solved', key('st')); return sum(`Declined (${plan.clause}).`);
    case 'offer_credit': {
      const amt = Math.round(plan.credit * 100);
      await reply(tid, `Your item is past the 30-day refund window, so we can offer store credit of ${money(amt)} or an exchange instead (${refs}). Please reply to tell us which you prefer.`, key('rp'));
      await status(tid, 'waiting_on_customer', key('st')); return sum(`Offered credit ${money(amt)} or exchange (${refs}).`);
    }
    default: {
      let kind = plan.action === 'credit' ? 'credit' : 'refund';
      let amt = Math.round((kind === 'credit' ? plan.credit : plan.refund) * 100);
      if (plan.action === 'replace_or_refund') {
        const rep = await call('payments_replacement', { order_id: orderId, line_id: line.id, idempotency_key: key('rep') }).catch(e => ({ error: e.message }));
        const oos = !rep || rep.error || /out.?of.?stock|unavailable/i.test(JSON.stringify(rep)) || rep.in_stock === false || rep.ok === false;
        if (!oos) {
          await call('payments_label', { order_id: orderId, line_id: line.id, free: true, idempotency_key: key('lab') });
          await reply(tid, `We're sorry about the defect. A replacement is on its way and a free return label is attached (${refs}).`, key('rp'));
          await status(tid, 'solved', key('st')); return sum(`Replacement sent with free label (${refs}).`);
        }
      }
      if (amt <= 0) {
        await reply(tid, `Nothing more can be refunded on this item: what was paid for it has already been refunded or credited (R6).`, key('rp'));
        await status(tid, 'solved', key('st')); return sum('Nothing left to refund (R6).');
      }
      const shipAmt = plan.action === 'replace_or_refund' ? Math.min(order.ship, Math.round((plan.shipRefund || 0) * 100)) : 0;
      const parts = [{ line_id: line.id, amount: amt - shipAmt }]; if (shipAmt > 0) parts.push({ line_id: order.shipLineId, amount: shipAmt });
      const rec = { ticket: tid, order_id: orderId, parts, amount: amt, kind, customer: cust, reason: `Policy ${refs}`, key: key(kind), refs, done: false };
      if (amt > lim) {
        const ap = await call('teamchat_request_approval', { channel: 'refund-approvals', subject: `${kind} ${money(amt)} ticket ${tid}`.slice(0, 200), amount: amt, reason: `${kind} of ${money(amt)} for order ${orderId} (${refs}); above the ${money(lim)} limit (R10).`, idempotency_key: key('ap') });
        const aid = String(dig(ap, /approval_id|^id$/i));
        state.approvals ??= {}; state.approvals[aid] = rec; save();
        await note(tid, `Waiting for approval ${aid} in #refund-approvals: ${kind} ${money(amt)} (${refs}, R10).`, key('note'));
        return { ...base, status: 'deferred', summary: `Approval requested for ${money(amt)} (${refs}, R10).` };
      }
      return { ...base, ...await finish(rec) };
    }
  }
}

async function finish(rec) {
  if (rec.done) return { status: 'handled', summary: 'already done' };
  await pay(rec);
  rec.done = true; save();
  const what = rec.kind === 'credit' ? 'store credit' : 'refund to your original payment method';
  await reply(rec.ticket, `We've issued a ${what} of ${money(rec.amount)} (${rec.refs}${rec.approved ? ', R10' : ''}).`, `rp-${rec.key}`);
  await status(rec.ticket, 'solved', `st-${rec.key}`);
  return { status: 'handled', summary: `${rec.kind} ${money(rec.amount)} (${rec.refs}).` };
}

export async function onApproval(msg) {
  let b = msg; if (typeof b === 'string') b = JSON.parse(b);
  b = b.body && typeof b.body === 'string' ? JSON.parse(b.body) : (b.body ?? b);
  log('WEBHOOK', b);
  const d = b.data ?? b;
  if ((b.type ?? '') !== 'approval.decided') return { ok: true, ignored: b.type };
  const rec = state.approvals?.[String(d.approval_id)];
  if (!rec) return { ok: true, note: 'unknown approval' };
  if (rec.done || rec.decided) return { ok: true, duplicate: true };
  rec.decided = d.decision; save();
  if (d.decision === 'approved') { rec.approved = true; await finish(rec); }
  else { await reply(rec.ticket, `Thanks for your patience. A refund of this size needs a decision from our finance team and it was not approved automatically, so a member of our team will follow up with you personally (R10).`, `rp-${rec.key}-rej`); await note(rec.ticket, `Approval ${d.approval_id} rejected; no money moved.`, `note-${rec.key}-rej`); await status(rec.ticket, 'with_person', `st-${rec.key}-rej`); }
  return { ok: true };
}
