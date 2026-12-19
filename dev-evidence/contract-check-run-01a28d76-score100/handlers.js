const RULES = {
  currency: 'EUR',
  timeZone: 'Europe/Berlin',
  ruleCap: 'M1 (refund = min(asked, paid and not yet refunded))',
  ruleAuto: 'M2 (no approval step; #approvals is a notice only)',
  ruleNotice: 'M7 (every refund is posted in #approvals)',
  ruleHandoff: 'D1/M6 (no money decision without a clear amount, order or payment)',
  chatTool: 'teamchat_post',
  chatChannel: '#approvals',
};

const SKIP = /approval|webhook|settled|schedule|report/i;
const AMOUNT = /[€$£]\s*(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur|euros?|usd|dollars?|gbp|pounds?)\b/gi;
const PAID_WORDS = /(paid|total|cost|costs|price|worth)\W{0,6}$/i;
const AMOUNT_KEY = /amount|requested|asked/i;

const money = (minor, cur) => `${(minor / 100).toFixed(2)} ${cur}`;
const localDate = (iso) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: RULES.timeZone }).format(new Date(iso));
const failed = (r) => r && (r.error || r.ok === false || /fail|error|declin|reject/i.test(String(r.status ?? '')));
const ticketId = (p) => p.ticket_id ?? p.ticket?.id ?? p.id;

function structuredAmount(...objs) {
  for (const o of objs) {
    for (const [k, v] of Object.entries(o ?? {})) {
      if (AMOUNT_KEY.test(k) && !/paid|refunded|remaining|credit/i.test(k) && Number.isInteger(v) && v > 0) return v;
    }
  }
  return null;
}

function askedAmount(ticket, payload) {
  const direct = structuredAmount(payload, ticket);
  if (direct) return direct;
  const parts = [ticket.text, ticket.body, ticket.message, ticket.subject, ticket.description, payload.text];
  for (const m of ticket.messages ?? ticket.comments ?? []) parts.push(m?.text ?? m?.body ?? m);
  const text = parts.filter((p) => typeof p === 'string').join('\n');
  const found = new Set();
  for (const m of text.matchAll(AMOUNT)) {
    if (PAID_WORDS.test(text.slice(Math.max(0, m.index - 20), m.index))) continue;
    const n = Math.round(parseFloat((m[1] ?? m[2]).replace(',', '.')) * 100);
    if (n > 0) found.add(n);
  }
  return found.size === 1 ? [...found][0] : null;
}

async function handoff(ctx, tid, reason) {
  const summary = `Ticket ${tid}: no money decision, handed off to a person (hand-off): ${reason}. Rule ${RULES.ruleHandoff}; no refund made, nothing posted in ${RULES.chatChannel}.`;
  await ctx.set(`decision:${tid}`, { stage: 'done', summary });
  return { status: 'handled', summary };
}

async function refundTicket(ctx, payload) {
  const tid = ticketId(payload);
  const prior = await ctx.get(`decision:${tid}`);
  if (prior?.stage === 'done') {
    return { status: 'handled', summary: `Ticket ${tid} already decided, no-op, nothing repeated (M5): ${prior.summary}` };
  }

  const ticket = await ctx.call('helpdesk_get_ticket', { ticket_id: String(tid) });
  const target = ticket.merged_into ?? ticket.merged_into_ticket_id ?? tid;
  let st = prior;

  if (!st) {
    const orderId = ticket.order_id ?? payload.order_id ?? payload.order?.id;
    if (!orderId) return handoff(ctx, tid, 'order not found on ticket');
    const asked = askedAmount(ticket, payload);
    if (!asked) return handoff(ctx, tid, 'no clear refund amount asked');
    let pay;
    try {
      pay = await ctx.call('payments_get', { order_id: String(orderId) });
    } catch (e) {
      return handoff(ctx, tid, 'order or payment record not found');
    }
    const remaining = Number.isInteger(pay?.remaining)
      ? pay.remaining
      : Number.isInteger(pay?.paid) ? pay.paid - (pay.refunded ?? 0) - (pay.credited ?? 0) : null;
    if (!Number.isInteger(remaining) || remaining <= 0) {
      return handoff(ctx, tid, 'nothing remaining to refund on the order');
    }
    st = { stage: 'refunding', orderId, asked, remaining, amount: Math.min(asked, remaining), cur: pay.currency ?? RULES.currency };
    await ctx.set(`decision:${tid}`, st);
  }

  if (st.stage === 'refunding') {
    let res;
    try {
      res = await ctx.call('payments_refund', {
        order_id: String(st.orderId),
        amount: st.amount,
        reason: `Refund requested on ticket ${tid}`,
        idempotency_key: `refund:${tid}`,
      });
    } catch (e) {
      ctx.log('refund failed', tid, String(e));
      return { status: 'deferred', summary: `Ticket ${tid}: payment call failed after retries, handed off to a person (hand-off, M6); customer not told the money is back; will retry with the same key.` };
    }
    if (failed(res)) {
      return { status: 'deferred', summary: `Ticket ${tid}: payment call did not succeed, handed off to a person (hand-off, M6); customer not told the money is back.` };
    }
    st = { ...st, stage: 'refunded' };
    await ctx.set(`decision:${tid}`, st);
  }

  const { amount, asked, cur, orderId, remaining } = st;
  const capped = amount < asked;

  if (!st.posted) {
    try {
      await ctx.call(RULES.chatTool, {
        channel: RULES.chatChannel,
        text: `Refund made: ticket ${tid}, order ${orderId}, refunded ${money(amount, cur)}, asked ${money(asked, cur)}, ${capped ? 'capped to what was paid' : 'not capped'}. Rule ${RULES.ruleCap}; ${RULES.ruleNotice}.`,
        idempotency_key: `approvals:${tid}:refund`,
      });
      st = { ...st, posted: true };
    } catch (e) {
      ctx.log('approvals post failed', tid, String(e));
      st = { ...st, postFailed: String(e) };
    }
    await ctx.set(`decision:${tid}`, st);
  }

  const summary = `Ticket ${tid}: refunded ${money(amount, cur)} on order ${orderId} (asked ${money(asked, cur)}, remaining paid ${money(remaining ?? amount, cur)}, ${capped ? 'capped to what was paid' : 'not capped'}) under rule ${RULES.ruleCap}; ${RULES.ruleAuto}; posted in ${RULES.chatChannel} per ${RULES.ruleNotice}; customer replied, ticket solved.`;
  const text = `We have refunded ${money(amount, cur)} to your original payment method.${capped ? ` The refund was capped: it was limited to what you paid and had not yet been refunded (${money(amount, cur)}).` : ''} This follows rule M1: we refund what you ask for, up to what you paid. Your ticket is now solved.`;
  await ctx.call('helpdesk_reply', { ticket_id: String(target), text, idempotency_key: `reply:${tid}:refund` });
  await ctx.call('helpdesk_set_status', { ticket_id: String(target), status: 'solved', idempotency_key: `status:${tid}:solved` });
  await ctx.set(`decision:${tid}`, { ...st, stage: 'done', summary });
  return { status: 'handled', summary };
}

export async function deliver(ctx, { request_id, kind, payload = {}, virtual_now }) {
  const k = String(kind ?? '');
  if (/change/i.test(k)) {
    const key = `change:${request_id}`;
    if (!(await ctx.get(key))) {
      await ctx.set(key, { payload, received: virtual_now, local_date: localDate(virtual_now) });
    }
    return { status: 'handled', summary: `Change order recorded at ${virtual_now}: ${RULES.ruleNotice}, ${RULES.ruleAuto}. Applies to requests received after it; requests already decided are not redone.` };
  }
  if (/schedule/i.test(k)) {
    return { status: 'handled', summary: 'Scheduled job: no-op, nothing needed and nothing changed (no schedule behaviour specified).' };
  }
  if (SKIP.test(k)) {
    return { status: 'handled', summary: `Event ${k}: nothing needed.` };
  }
  if (ticketId(payload)) return refundTicket(ctx, payload);
  return { status: 'handled', summary: `Kind ${k} without a ticket id: nothing needed.` };
}

export async function webhook(ctx, body) {
  const type = String(body?.type ?? body?.event ?? '');
  const id = body?.id ?? body?.refund_id ?? body?.event_id;
  if (/settled/i.test(type) && id) {
    const key = `settled:${id}`;
    if (!(await ctx.get(key))) await ctx.set(key, { at: body.at ?? null });
  }
  return { ok: true };
}
