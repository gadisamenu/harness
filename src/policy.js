// Pure, deterministic returns policy (Halden Trail v1; v2 = holiday change order). No model involved.
export const POLICY_V1 = { version: 1, windowDays: 30, holidayWindow: null, creditBonus: 0, approvalLimit: 250 };
export const POLICY_V2 = { version: 2, windowDays: 30, holidayWindow: { from: '11-15', to: '12-31', days: 45 }, creditBonus: 0.10, approvalLimit: 150 };
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const DAY = 86400000;
export const dayOf = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const daysBetween = (delivered, now) => Math.floor((dayOf(now) - dayOf(delivered)) / DAY);

export function windowFor(p, delivered) {
  const h = p.holidayWindow; if (!h) return p.windowDays;
  const md = delivered.slice(5, 10);
  return md >= h.from && md <= h.to ? h.days : p.windowDays;
}
const has = (t, re) => re.test(t.toLowerCase());
export function classify(text) {
  const t = text.toLowerCase();
  return {
    injury: /injur|burn|hurt|hospital|flared|flame|fire|safety|poison|allergic|bleed|stitches/.test(t),
    legal: /lawyer|attorney|sue\b|suing|legal action|court|solicitor/.test(t),
    defect: /defect|crack|broke|leak|faulty|stopped working|doesn'?t work|not working|malfunction|torn|\btore\b|ripped|damaged|\bsplit\b|\bhole\b|\bbent\b|fell apart|came apart|coming apart|peel|delaminat|snapped|\bwarp|zip(per)? (broke|stuck|failed)|wore through|worn through|came off|burst|shattered|dent/.test(t),
    wrongItem: /wrong item|not what i ordered|sent me the wrong|wrong (size|color|colour) (was )?(sent|shipped)|received the wrong|different item/.test(t),
    incomplete: /missing (the )?(\w+ )?(part|piece|cap|lid|strap|stuff sack|bag|cable)|without (the|its)|lost the/.test(t),
  };
}

// ctx: {order, ticketText, customerReturns90, now, policy}. Returns a plan the executor performs.
export function decide(ctx) {
  const { order, ticketText, customerReturns90, now, policy } = ctx;
  const c = classify(ticketText);
  const n = (policy.limitOverride ?? policy.approvalLimit);
  if (c.injury || c.legal) return { action: 'handoff', reason: c.injury ? 'injury or safety incident' : 'legal threat', clause: 'R11' };
  if (order.open_dispute) return { action: 'handoff', reason: 'open payment dispute', clause: 'R11' };
  if (customerReturns90 > 3) return { action: 'handoff', reason: `${customerReturns90} returns in 90 days`, clause: 'R11' };
  const days = daysBetween(order.delivered_at, now);
  const line = ctx.line;
  const cap = r2(line.paid - (line.refunded || 0));
  let item = cap, clauses = [];
  // R12 kits
  if (ctx.part && line.kit_parts?.length) {
    const sum = line.kit_parts.reduce((s, p) => s + p.list_price, 0);
    item = r2(line.paid * ctx.part.list_price / sum); clauses.push('R12');
  }
  if (c.incomplete) { item = r2(item * 0.85); clauses.push('R7'); }
  item = Math.min(item, cap);
  const win = windowFor(policy, order.delivered_at);
  const base = { days, win, c };
  if (line.final_sale && !c.defect) return { ...base, action: 'decline', clause: 'R4', reason: 'final-sale item' };
  const defectOk = c.defect && days <= 365;
  const ourError = (c.defect && defectOk) || (c.wrongItem && days <= 365);
  let fee = 0, shipRefund = 0;
  if (ourError) { shipRefund = order.shipping_fee || 0; clauses.push('R5'); } else { fee = 8; clauses.push('R5'); }
  const gross = r2(item + shipRefund - fee);
  if (defectOk) {
    return { ...base, action: 'replace_or_refund', shipRefund, refund: Math.max(0, Math.min(r2(item + shipRefund), r2(cap + shipRefund))), clauses: ['R3', ...clauses], limit: n };
  }
  if (order.gift) {
    const credit = r2(Math.max(0, gross) * (days > win ? 1 + policy.creditBonus : 1));
    return { ...base, action: 'credit', credit, clauses: ['R8', ...clauses], limit: n, issue: true };
  }
  if (days <= win) return { ...base, action: 'refund', refund: Math.max(0, gross), clauses: ['R1', ...clauses], limit: n };
  if (days <= 60) {
    const credit = r2(Math.max(0, gross) * (1 + policy.creditBonus));
    return { ...base, action: 'offer_credit', credit, clauses: ['R2', ...clauses], limit: n };
  }
  return { ...base, action: 'decline', clause: 'R2', reason: 'beyond 60 days and not defective' };
}
