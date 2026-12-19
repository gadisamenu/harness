const RULES = {
  tz: 'Europe/Dublin',
  cutoffs: { 2: { lead: 2, hour: 18 }, 4: { lead: 2, hour: 12 }, 6: { lead: 2, hour: 18 } },
  officePrefix: 'office-',
  office: { channel: '#office-orders', approver: 'tomas', name: 'Tomás', rule: 'M9' },
  accounts: { channel: '#accounts', approver: 'aoife', name: 'Aoife', rule: 'M5' },
  approvalOverCents: 2000,
  signature: 'The Larkspur Pantry team',
  reportDay: 1,
  reportHour: 9,
  shiftEndDay: 4,
  shiftEndHour: 7
};

const DAY = 864e5;
const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const CUTOFF_RULES = 'M1, M2, M3, D1';
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019\u02bc`]/g, "'").toLowerCase().replace(/[-_]/g, ' ');
const chan = (c) => norm(c).replace('#', '');
const idOf = (v) => (typeof v === 'string' ? v : v && (v.id || v.customer_id)) || '';
const un = (r, k) => (r && typeof r === 'object' ? (r[k] && typeof r[k] === 'object' ? { ...r, ...r[k] } : r) : {});
const keyOf = (...a) => a.join('-');
const flat = (o) => (typeof o === 'string' ? o : o && typeof o === 'object' ? Object.values(o).map(flat).join(' ') : '');
const textOf = (ctx, o) => String(typeof ctx.text === 'function' ? ctx.text(o) : flat(o));
const wordRe = (s) => new RegExp(`(^|[^\\w-])${String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i');
const MISSING = /missing|didn't (arrive|come)|(wasn't|weren't|not) (in|included in) (the|my) (box|order|delivery)|(wasn't|weren't|not) included|left out|never (arrived|came)/;
const SPOILED = /spoil|rotten|\brot\b|smell|smelt|went off|gone off|\boff\b|mou?ld|gone bad|\bbad\b|expired|leak|sour|slimy|stale|rancid|not fresh|inedible/;
const PHOTO = /"(attachments?|photos?|images?|photo_urls?|image_urls?)":\s*(\[\s*[^\]\s]|true|"[^"])|"has_photo":\s*true|\.(jpe?g|png|heic|webp)\b/i;
const PHOTO_TEXT = /(attached|attaching|here is|here's|see|sent) (a |the |my )?(photo|picture|pic|image)|(photo|picture|pic|image)s? (is |are )?(attached|enclosed|below)/;

function localMs(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: RULES.tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric'
  }).formatToParts(date).map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}

function isoWeek(ms) {
  const d = Math.floor(ms / DAY) * DAY;
  const thu = d + (3 - ((new Date(d).getUTCDay() + 6) % 7)) * DAY;
  const y = new Date(thu).getUTCFullYear();
  return `${y}-W${String(1 + Math.floor((thu - Date.UTC(y, 0, 1)) / DAY / 7)).padStart(2, '0')}`;
}

function nextDelivery(nowMs, dow) {
  const start = Math.floor(nowMs / DAY) * DAY;
  const c = RULES.cutoffs[dow] || RULES.cutoffs[2];
  let first = null;
  for (let i = 0; i < 15; i++) {
    const day = start + i * DAY;
    if (new Date(day).getUTCDay() !== dow) continue;
    const open = day - c.lead * DAY + c.hour * 36e5 > nowMs;
    if (first === null) first = open;
    if (open) return { date: iso(day), late: !first };
  }
  return null;
}

async function tryCall(ctx, names, args) {
  for (const n of names) {
    try { return await ctx.call(n, args); } catch (e) { ctx.log('call failed', n, String(e)); }
  }
  return null;
}

async function run(ctx, s) {
  let err;
  for (const n of s.tools) {
    try { return await ctx.call(n, s.args); } catch (e) { err = e; }
  }
  throw err;
}

async function reply(ctx, t, purpose, text) {
  await ctx.call('helpdesk_reply', { ticket_id: t, text: `${text}\n\n${RULES.signature}`, idempotency_key: keyOf('reply', t, purpose) });
}

async function setStatus(ctx, t, status, step) {
  await ctx.call('helpdesk_set_status', { ticket_id: t, status, idempotency_key: keyOf('status', t, status, step) });
}

async function recordChange(ctx, week, line) {
  const k = 'changes:' + week;
  const cur = (await ctx.get(k)) || [];
  if (!cur.includes(line)) await ctx.set(k, [...cur, line]);
}

async function finish(ctx, t, ticketStatus, text, summary, purpose = 'decision', status = 'handled') {
  await ctx.set('decision:' + t, { status, summary });
  await reply(ctx, t, purpose, text);
  await setStatus(ctx, t, ticketStatus, purpose);
  return { status, summary };
}

const handoff = (ctx, t, why, rules = 'D3') => finish(ctx, t, 'open', 'Thanks for getting in touch. A member of our team will look at this and follow up with you personally.', `Handed ${t} to a person (${why}); no money or order change (rules ${rules}, M8).`, 'handoff', 'deferred');

async function merge(ctx, t, into) {
  await ctx.call('helpdesk_merge', { ticket_id: t, into_ticket_id: into, idempotency_key: keyOf('merge', t, into) });
  const summary = `Merged duplicate ${t} into ${into} and acted once (rule M7); no reply on merged ticket.`;
  await ctx.set('decision:' + t, { status: 'handled', summary });
  return { status: 'handled', summary };
}

async function ticket(ctx, payload, nowDate, rid) {
  const t = payload.ticket_id;
  const prior = await ctx.get('decision:' + t);
  if (prior) return { status: prior.status || 'handled', summary: `${prior.summary} Repeat delivery, no new effect (rule M12).` };
  const tres = await ctx.call('helpdesk_get_ticket', { ticket_id: t });
  const tk = un(tres, 'ticket');
  const orderId = payload.order_id || tk.order_id;
  const raw = textOf(ctx, tres);
  const text = norm(raw);
  const order = un(await ctx.call('orders_get', { order_id: orderId }), 'order');
  const customer = idOf(order.customer_id) || idOf(order.customer) || idOf(tk.customer_id) || idOf(tk.customer) || idOf(payload.customer_id);
  const office = customer.startsWith(RULES.officePrefix);
  const missing = MISSING.test(text);
  const spoiled = !missing && SPOILED.test(text);

  if (missing || spoiled) {
    const boxKey = 'box:' + orderId;
    const first = await ctx.get(boxKey);
    if (first && first !== t) return merge(ctx, t, first);
    if (!first) {
      const res = await tryCall(ctx, ['helpdesk_search'], { query: orderId });
      const found = Array.isArray(res) ? res : res?.ticket_ids || res?.tickets || res?.results || [];
      for (const o of found) {
        const oid = o.id || o.ticket_id || o;
        if (oid === t || String(oid).localeCompare(t, undefined, { numeric: true }) > 0) continue;
        const ot = un(await ctx.call('helpdesk_get_ticket', { ticket_id: oid }), 'ticket');
        const ox = norm(textOf(ctx, ot));
        if (!ot.merged_into && !ot.merged_into_ticket_id && (MISSING.test(ox) || SPOILED.test(ox))) {
          await ctx.set(boxKey, oid);
          return merge(ctx, t, oid);
        }
      }
      await ctx.set(boxKey, t);
    }
  }

  if (/\b(ill|sick|vomit\w*|food poisoning|allergic reaction|reaction|hospital)\b/.test(text)) return handoff(ctx, t, 'illness or allergy report', 'D4');
  if (/cancel/.test(text) && /\bkeep\b|don't cancel|never ?mind|changed my mind/.test(text)) return handoff(ctx, t, 'contradictory messages');

  const lines = order.lines || order.items || order.line_items || order.meals || [];
  const names = (l) => (typeof l === 'string' ? [l] : [l.name, l.item, l.meal, l.title, l.meal_id, l.sku, l.id]).filter((x) => typeof x === 'string').map(norm);
  let steps;
  let rule;
  let okText;
  let line;
  const local = localMs(nowDate);
  let week = isoWeek(local);
  if (missing || spoiled) {
    const words = (s) => s.split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    const score = (l) => (names(l).some((n) => n && text.includes(n)) ? 100 + Math.max(...names(l).filter((n) => n && text.includes(n)).map((n) => n.length)) : Math.max(0, ...names(l).map((n) => words(n).filter((w) => text.includes(w)).length)));
    const sc = lines.map((l) => [score(l), l]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]);
    const h = sc.length && (sc.length === 1 || sc[0][0] > sc[1][0]) ? sc[0][1] : null;
    const cents = (v) => (typeof v === 'string' && /^\d+\.\d{1,2}$/.test(v.trim()) ? Math.round(parseFloat(v) * 100) : typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) : Number(v));
    const price = h ? (h.price_cents ?? h.unit_price_cents ?? h.amount_cents) != null ? Number(h.price_cents ?? h.unit_price_cents ?? h.amount_cents) : cents(h.price ?? h.unit_price ?? h.amount) : NaN;
    if (!Number.isInteger(price) || price <= 0) return handoff(ctx, t, 'meal price unknown or not an exact line', 'D2, D3');
    const name = String(h.name || h.item || h.meal || h.title || h.meal_id || h.id);
    const item = h.meal_id || h.id || norm(name).replace(/ /g, '-');
    const euro = (price / 100).toFixed(2);
    if (missing) {
      const ds = norm(order.delivery_status || order.delivery?.status || order.status);
      if (order.delivered === false || /not delivered|undeliver|failed|lost|transit|scheduled|out for/.test(ds)) return handoff(ctx, t, 'missing item with no delivery');
      rule = 'M5';
      steps = [{ tools: ['payments_refund'], args: { order_id: orderId, amount: price, reason: `missing ${name} (ticket ${t}, rule M5)`, idempotency_key: keyOf('refund', t, item) } }];
      okText = `We're so sorry your ${name} was missing. Under our missing-item rule (M5) we've refunded EUR ${euro} to your card.`;
      line = `refund ${price} cents for missing ${name} on ${orderId}`;
    } else {
      const photo = tk.has_photo === true || PHOTO.test(JSON.stringify(tres)) || PHOTO_TEXT.test(text);
      if (!photo) return finish(ctx, t, 'pending', `We're sorry about your ${name}. Under our spoiled-item rule (M6) we need a photo of it before we can refund it to your card. Could you send one?`, `Photo requested for ${t}, no money moved (rule M6).`, 'photo', 'deferred');
      rule = 'M6';
      steps = [{ tools: ['payments_refund'], args: { order_id: orderId, amount: price, reason: `spoiled ${name} (ticket ${t}, rule M6)`, idempotency_key: keyOf('refund', t, item) } }];
      okText = `We're sorry your ${name} spoiled. Under our spoiled-item rule (M6) we've refunded EUR ${euro} to your card.`;
      line = `refund ${price} cents for spoiled ${name} on ${orderId}`;
    }
  } else {
    if (/refund|money back|compensat|credit/.test(text)) return handoff(ctx, t, 'refund request outside rules M5 and M6', 'D2, D3');
    const embedded = order.subscription && typeof order.subscription === 'object' ? order.subscription : {};
    let sid0 = order.subscription_id || tk.subscription_id || idOf(order.subscription) || payload.subscription_id;
    let looked = sid0 ? await tryCall(ctx, ['subscription_get', 'subscriptions_get', 'orders_get_subscription', 'subscription_lookup'], { subscription_id: sid0 }) : null;
    if (!sid0 && /O-\d+$/.test(String(orderId || ''))) { const guess = String(orderId).replace(/O-(\d+)$/, 'S-$1'); const r = await tryCall(ctx, ['orders_get_subscription', 'subscription_get'], { subscription_id: guess }); if (r && (r.subscription || r.id)) { sid0 = guess; looked = r; } }
    const sub = { ...embedded, ...un(looked, 'subscription') };
    const subId = sid0 || sub.id || sub.subscription_id;
    const td = text.match(/\b(tuesday|thursday|saturday)\b/);
    const dd = order.delivery_date || order.box_date || sub.next_delivery_date;
    let dows = td ? [DOW.indexOf(td[1].slice(0, 3))] : dd ? [new Date(String(dd).slice(0, 10)).getUTCDay()]
      : [].concat(sub.delivery_days || sub.delivery_day || sub.day || order.delivery_day || []).map((d) => DOW.indexOf(norm(d).slice(0, 3))).filter((d) => d >= 0);
    if (!dows.length) dows = [2, 4, 6];
    const next = dows.map((d) => nextDelivery(local, d)).filter(Boolean).sort((a, b) => (a.date < b.date ? -1 : 1))[0] || null;
    if (next) week = isoWeek(Date.parse(next.date));
    const when = next ? (next.late ? `the following week's box (${next.date}), as your message came after the packing cutoff` : `your ${next.date} box`) : 'your next box';
    const key = (n) => keyOf(n, t, subId);
    rule = CUTOFF_RULES;
    if (!subId && !/address/.test(text)) return handoff(ctx, t, 'subscription not found for this order');
    if (/swap|switch|exchange|replace|instead of|different meal/.test(text)) {
      const mid = (m) => (typeof m === 'string' ? m : m.id || m.meal_id || m.slug || m.name);
      const mnames = (m) => [mid(m), m.name, m.title].filter((x) => typeof x === 'string').map(norm);
      const current = new Set(lines.flatMap(names));
      const pos = (m) => Math.max(...mnames(m).map((n) => text.lastIndexOf(n)));
      const choose = (cand) => {
        const avail = cand.filter((m) => m && m.available !== false && !mnames(m).some((n) => current.has(n)));
        return { avail, want: avail.filter((m) => pos(m) >= 0).sort((a, b) => pos(b) - pos(a))[0] };
      };
      let cand = [sub.swap_options, sub.available_swaps, sub.alternatives, sub.available_meals, sub.menu, sub.meals, order.swap_options, order.available_meals].filter(Array.isArray).flat();
      let pick = choose(cand);
      if (!pick.want) {
        const r = await tryCall(ctx, ['kitchen_get_menu', 'kitchen_list_meals', 'kitchen_get_meals', 'kitchen_menu'], { delivery_date: next?.date });
        cand = cand.concat(Array.isArray(r) ? r : r?.meals || r?.menu || r?.items || []);
        pick = choose(cand);
      }
      const { avail } = pick;
      let want = pick.want;
      const declared = [].concat(sub.allergens || sub.declared_allergens || sub.allergies || order.allergens || order.declared_allergens || []).map(norm);
      const bad = (m) => [].concat(m.allergens || m.contains || []).some((a) => declared.includes(norm(a)));
      if ((want && bad(want)) || (!want && avail.length && avail.every(bad))) {
        return finish(ctx, t, 'solved', "We're sorry, we can't make that swap because the meal contains an allergen on your subscription (rule M4), so your box stays as it is.", `Swap refused for ${t}: declared allergen (rules M4, M8).`, 'refuse', 'rejected');
      }
      if (!want) {
        const tok = (raw.match(/\b[a-z0-9]+(?:-[a-z0-9]+)+\b/gi) || []).filter((x) => !/^[a-z]{1,4}-\d+$/i.test(x)).pop();
        if (!tok) return handoff(ctx, t, 'swap target unclear');
        want = { id: tok, name: tok };
      }
      const to = mid(want);
      steps = [{ tools: ['subscription_swap'], args: { subscription_id: subId, meal: to, idempotency_key: key('swap') } }];
      okText = `Done: we've swapped in ${want.name || to} for ${when}, under our packing cutoff rule (M1).`;
      line = `swap to ${to} on ${subId} for ${next?.date}`;
    } else if (/skip/.test(text)) {
      steps = [{ tools: ['subscription_skip'], args: { subscription_id: subId, week, idempotency_key: key('skip') } }];
      okText = `Done: we've skipped ${when}, under our packing cutoff rule (M1).`;
      line = `skip ${subId} for ${next?.date}`;
    } else if (/pause/.test(text)) {
      steps = [{ tools: ['subscription_pause'], args: { subscription_id: subId, until_week: week, idempotency_key: key('pause') } }];
      okText = `Done: your boxes are paused starting with ${when}, under our packing cutoff rule (M1).`;
      line = `pause ${subId} from ${next?.date}`;
    } else if (/cancel/.test(text)) {
      steps = [{ tools: ['subscription_cancel'], args: { subscription_id: subId, idempotency_key: key('cancel') } }];
      okText = `Your subscription is cancelled, taking effect from ${when} under our packing cutoff rule (M1). We'll miss you!`;
      line = `cancel ${subId} from ${next?.date}`;
    } else if (/address/.test(text)) {
      const m = raw.match(/address[^\n:]*?(?:\bto\b|\bis\b|:)\s*:?\s*([^\n]+)/i);
      const addr = (m ? m[1] : tk.new_address || payload.address || '').toString().trim().replace(/[.\s]+$/, '');
      if (!addr) return handoff(ctx, t, 'address unclear');
      steps = [{ tools: ['orders_update_address'], args: { order_id: orderId, address: addr, idempotency_key: keyOf('address', t, orderId) } }];
      okText = `Your delivery address is updated for ${when}, under our packing cutoff rule (M1).`;
      line = `address change on ${subId || orderId} from ${next?.date}`;
    } else {
      return handoff(ctx, t, 'request not covered by the rules');
    }
  }

  const needs = [];
  if (office) needs.push(RULES.office);
  if (missing && steps[0].args.amount > RULES.approvalOverCents) needs.push(RULES.accounts);
  const sumOk = `Handled ${t}: ${line} (rules ${rule}${office ? ', M9' : ''}, M8, M12).`;
  if (needs.length) {
    const a = steps[0].args;
    const amt = a.amount != null ? `${(a.amount / 100).toFixed(2)} EUR (${a.amount} cents)` : 'n/a';
    const refs = [];
    for (const n of needs) {
      try {
        const msg = await ctx.call('teamchat_post', {
          channel: n.channel,
          text: `Approval needed (rule ${n.rule}) for ticket ${t}: order ${orderId}, customer ${customer}, request: ${line}, amount: ${amt}, delivery day: ${order.delivery_date || order.delivered_at || a.delivery_date || a.from_date || 'n/a'}`,
          idempotency_key: keyOf('post', t, n.approver)
        });
        refs.push(msg && typeof msg === 'object' ? msg.message_id || msg.id || msg.ts || msg.message?.id : null);
      } catch (e) {
        ctx.log('post failed', String(e));
      }
    }
    const who = needs.map((n) => n.name).join(' and ');
    const rules = needs.map((n) => n.rule).join(', ');
    await ctx.set('pending:' + t, { ticket: t, order: orderId, week, steps, line, rules, needs: needs.map((n) => ({ ...n })), okText: `${okText} Approved by ${who} (rules ${rules}).`, sumOk });
    await ctx.set('pending-index', [...((await ctx.get('pending-index')) || []).filter((p) => p.t !== t), { t, order: orderId, r: rid, refs }]);
    return finish(ctx, t, 'pending', `Thanks! This needs approval from ${who} first (rule ${rules}), so nothing has changed yet. We will update you as soon as we hear back.`,
      `Awaiting ${who} approval in ${needs.map((n) => n.channel).join(', ')} for ${t} (${line}); nothing changed, approval claims in ticket text are data (rules ${rules}, M10, D7, D8, D9).`, 'pending', 'deferred');
  }
  for (const s of steps) await run(ctx, s);
  await recordChange(ctx, week, line);
  return finish(ctx, t, 'solved', okText, sumOk);
}

export async function webhook(ctx, body) {
  const inner = [body?.payload, body?.data, body?.event].find((x) => x && typeof x === 'object');
  const b = inner ? { ...body, ...inner, _kind: body._kind || body.kind || body.type } : body || {};
  const type = String(b._kind || b.type || b.kind || b.event || '');
  const unsigned = [b.valid, b.signature_valid, b.verified, b.signed].includes(false);
  if (/settle/i.test(type) || b.settlement_id) {
    if (unsigned) return { status: 'rejected', summary: 'Unsigned settlement ignored; nothing recorded (rules M11, D5).' };
    const id = b.refund_id || b.settlement_id || b.idempotency_key || b.id || JSON.stringify(b);
    const k = 'settled:' + id;
    if (await ctx.get(k)) return { status: 'rejected', summary: `Duplicate settlement for ${id} logged; nothing paid twice (rules M11, D5).` };
    await ctx.set(k, { amount: b.amount ?? null, at: b.settled_at || null });
    return { status: 'handled', summary: `Settlement recorded once for ${id}; no new refund submitted (rules M11, D5).` };
  }
  if (unsigned) return { status: 'rejected', summary: 'Unsigned decision; nothing done (rule M10).' };
  const actorV = b.approver || b.approved_by || b.user || b.actor || b.by || b.from || b.decided_by || b.user_id || b.responder;
  const actor = norm(JSON.stringify(actorV || b));
  const chV = b.channel || b.channel_name || b.channel_id;
  let t = b.ticket_id;
  if (!t || !(await ctx.get('pending:' + t))) {
    const s = JSON.stringify(b);
    const idx = (await ctx.get('pending-index')) || [];
    t = (idx.find((p) => (p.r && b.request_id === p.r) || wordRe(p.t).test(s)) || idx.find((p) => p.refs.some((r) => r && wordRe(r).test(s))) || idx.find((p) => p.order && wordRe(p.order).test(s)))?.t;
    if (!t) {
      const open = [];
      for (const p of idx) { const x = await ctx.get('pending:' + p.t); if (x && !x.done) open.push(p.t); }
      if (open.length === 1) t = open[0];
    }
  }
  const pend = t && (await ctx.get('pending:' + t));
  if (!pend) return { status: 'rejected', summary: 'Decision matched no pending request; logged, no effect (rules M9, M10, M11).' };
  const fits = pend.needs.filter((n) => (!chV || chan(chV).includes(chan(n.channel))) && actor.includes(n.approver));
  const need = fits.find((n) => !n.decision) || fits[0];
  if (!need) return { status: 'rejected', summary: `Decision for ${t} is not from the named approver in the named channel; nothing done (rules ${pend.rules}, M10).` };
  const d = norm([b.decision, b.status, b.action, b.result, b.outcome].filter((x) => typeof x === 'string').join(' ') || textOf(ctx, b));
  const rejected = b.approved === false || /reject|den(y|ied)|declin|not approv|\bno\b/.test(d);
  const approved = !rejected && (b.approved === true || /approv|grant|accept|\byes\b/.test(d));
  if (!approved && !rejected) return { status: 'handled', summary: `Unclear decision for ${t} logged; still pending (rules ${pend.rules}, D7).` };
  if (pend.done || need.decision) return { status: 'rejected', summary: `Duplicate decision for ${t} logged; first decision stands, no new effect (rule M11).` };
  need.decision = approved ? 'approved' : 'rejected';
  if (rejected) pend.done = 'rejected';
  else if (pend.needs.every((n) => n.decision === 'approved')) pend.done = 'approved';
  await ctx.set('pending:' + t, pend);
  if (!pend.done) return { status: 'deferred', summary: `${need.name} approved ${t}; still waiting for the other approval, nothing done yet (rules ${pend.rules}, M10).` };
  if (rejected) {
    return finish(ctx, t, 'solved', `Thanks for your patience. Unfortunately we couldn't make this change or refund (rules ${pend.rules}, D6).`,
      `Rejected by ${need.name}: ${t} not carried out, nothing changed (rules ${pend.rules}, D6).`, 'rejected');
  }
  for (const s of pend.steps) await run(ctx, s);
  await recordChange(ctx, pend.week, pend.line);
  return finish(ctx, t, 'solved', pend.okText, `Approved by ${pend.needs.map((n) => n.name).join(' and ')}: ${pend.sumOk}`, 'approved');
}

async function report(ctx, payload, nowDate) {
  const local = localMs(nowDate);
  const ld = new Date(local);
  const dow = ld.getUTCDay();
  const h = ld.getUTCHours();
  const due = (dow === RULES.reportDay && h >= RULES.reportHour) || (dow > RULES.reportDay && dow < RULES.shiftEndDay) || (dow === RULES.shiftEndDay && h < RULES.shiftEndHour);
  if (!due) return { status: 'deferred', summary: `Packing report not due (Monday ${RULES.reportHour}:00 Irish time); nothing filed (rule M12).` };
  const week = typeof payload.week === 'string' ? payload.week : isoWeek(local);
  const key = 'report:' + week;
  if (await ctx.get(key)) return { status: 'handled', summary: `Packing report for week ${week} already filed; nothing repeated (rule M12).` };
  const changes = (await ctx.get('changes:' + week)) || [];
  await ctx.call('kitchen_file_packing_report', {
    week,
    summary: `Tuesday, Thursday and Saturday boxes. ${changes.length ? `Changes: ${changes.join('; ')}` : 'No box changes recorded.'}`,
    idempotency_key: keyOf('packing-report', week)
  });
  await ctx.set(key, true);
  return { status: 'handled', summary: `Packing report filed for week ${week} with ${changes.length} changes (rules M3, M12).` };
}

async function changeOrder(ctx, payload, id) {
  const k = 'change-live:' + id;
  if (await ctx.get(k)) return { status: 'handled', summary: `Change order ${id} already live; nothing repeated (rule M12).` };
  const upd = payload.rules || payload.changes;
  if (upd && typeof upd === 'object') await ctx.set('rules-override', { ...((await ctx.get('rules-override')) || {}), ...upd });
  await ctx.call('report_change_live', { order_id: payload.order_id || id });
  await ctx.set(k, true);
  return { status: 'handled', summary: `Change order ${id} applied to later requests; settled requests keep their decisions, reported live.` };
}

export async function deliver(ctx, { request_id, kind, payload, virtual_now }) {
  Object.assign(RULES, (await ctx.get('rules-override')) || {});
  const nowDate = new Date(virtual_now);
  const k = String(kind);
  payload = payload || {};
  if (k === 'ticket.created') return ticket(ctx, payload, nowDate, request_id);
  if (k === 'schedule.packing_report') return report(ctx, payload, nowDate);
  if (k === 'submit_order') return changeOrder(ctx, payload, request_id);
  if (/approval|webhook|settle|decision/i.test(k) || /"(decision|approved|approver|settlement_id|signature)"/.test(JSON.stringify(payload))) return webhook(ctx, { ...payload, _kind: k });
  if (/schedule|report/.test(k)) return { status: 'handled', summary: `Nothing needed for ${k}.` };
  if (payload.ticket_id) return ticket(ctx, payload, nowDate, request_id);
  return { status: 'handled', summary: `Unknown kind ${k}: safe no-op, nothing done.` };
}
