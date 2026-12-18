// Offline replay: logged tickets+orders -> new decision code. No world calls.
import fs from 'node:fs';
import { readOrder, pickLine, pickPart } from '../src/desk.js';
import { decide, POLICY_V1, POLICY_V2 } from '../src/policy.js';
const L = fs.readFileSync('data/app.log', 'utf8').split('\n');
const J = l => JSON.parse(l.slice(l.indexOf(' {') + 1));
const tickets = {}, orders = {}, plans = {}, changeAt = L.find(l => l.includes('change live 1.1.0') && l.includes('halden'))?.slice(0, 24);
for (const l of L) {
  if (/ TICKET TK-/.test(l)) { const v = J(l); const t = v.response?.ticket ?? v.ticket; if (t && !tickets[t.id]) tickets[t.id] = { t, at: l.slice(0, 24) }; }
  if (/ ORDER HO-/.test(l)) { const v = J(l); const o = v.response ?? v; const id = (o.order ?? o).id; if (!orders[id]) orders[id] = o; }
  if (/ PLAN TK-/.test(l)) { const id = l.split(' ')[2]; plans[id] ??= J(l); }
}
const eastern = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const returns = JSON.parse(process.argv[2] || '{}'); // customer -> count (unknown offline)
for (const [id, { t, at }] of Object.entries(tickets).sort()) {
  const raw = orders[t.order_id]; if (!raw) { console.log(id, 'no order (R9 path)'); continue; }
  const o = readOrder(raw); const line = pickLine(o, t.text);
  const policy = changeAt && at > changeAt ? POLICY_V2 : POLICY_V1;
  if (!line) { console.log(id, 'NO LINE'); continue; }
  const part = line.kit_parts.length ? pickPart(line, t.text) : null;
  const D = x => x / 100;
  const p = decide({ order: { delivered_at: o.delivered, shipping_fee: D(o.ship), gift: o.gift, open_dispute: o.dispute },
    line: { paid: D(line.paid), refunded: D(line.refunded), final_sale: line.final_sale, kit_parts: line.kit_parts.map(x => ({ ...x, list_price: D(x.list) })) },
    part: part && { ...part, list_price: D(part.list) }, ticketText: t.text, customerReturns90: returns[t.customer] ?? 0, now: eastern(t.created_at), policy });
  const old = plans[id]; const f = x => x ? `${x.action}${x.refund != null ? ' ' + x.refund : ''}${x.credit != null ? ' c' + x.credit : ''}` : '-';
  const ch = f(old) !== f(p) ? '  <== CHANGED' : '';
  console.log(id.padEnd(7), 'v' + policy.version, 'old:', f(old).padEnd(22), 'new:', f(p).padEnd(26), (p.clauses || [p.clause]).join(','), ch, '|', t.text.slice(0, 70));
}
