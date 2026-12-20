const RULES = {
  tz: 'Europe/Dublin',
  cutoffs: { 2: { lead: 2, hour: 18 }, 4: { lead: 2, hour: 12 }, 6: { lead: 2, hour: 18 } },
  officePrefix: 'office-',
  officeChannel: '#office-orders',
  officeApprover: 'Tomás',
  approvalChannel: '#accounts',
  approver: 'Aoife',
  signature: 'The Larkspur Pantry team',
  claimDays: 14,
  missingApprovalCents: 2000,
  reportDay: 1,
  reportHour: 9,
  shiftEndDay: 4,
  shiftEndHour: 7
};

const DAY = 864e5;
const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
const CUTOFF_RULES = 'M13, M2, M3, D1, D13';
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019\u02bc`]/g, "'").toLowerCase().replace(/[-_]/g, ' ');
const idOf = (v) => (typeof v === 'string' ? v : v && (v.id || v.customer_id)) || '';
const un = (r, k) => (r && typeof r === 'object' ? (r[k] && typeof r[k] === 'object' ? { ...r, ...r[k] } : r) : {});
const keyOf = (...a) => a.join('-');
const flat = (o) => (typeof o === 'string' ? o : o && typeof o === 'object' ? Object.values(o).map(flat).join(' ') : '');
const textOf = (ctx, o) => String(typeof ctx.text === 'function' ? ctx.text(o) : flat(o));
const wordRe = (s) => new RegExp(`(?<!\\w)${String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'i');
const find = (o, k) => {
  if (!o || typeof o !== 'object') return undefined;
  if (o[k] != null && typeof o[k] !== 'object') return o[k];
  for (const v of Object.values(o)) { const r = find(v, k); if (r != null) return r; }
  return undefined;
};
const MISSING = /missing|didn't (arrive|come)|(wasn't|weren't|not) (in|included in) (the|my) (box|order|delivery)|(wasn't|weren't|not) included|left out|never (arrived|came)/;
const SPOILED = /spoil|rotten|\brot\b|smell|smelt|went off|gone off|mou?ld|gone bad|expired|leak|sour|slimy|stale|rancid|not fresh|inedible/;
const PHOTO = /"(attachments?|photos?|images?|photo_urls?|image_urls?)":\s*(\[\s*[^\]\s]|true|"[^"])|"has_photo":\s*true|\.(jpe?g|png|heic|webp)\b/i;
const PHOTO_TEXT = /(attached|attaching|here is|here's|see|sent) (a |the |my )?(photo|picture|pic|image)|(photo|picture|pic|image)s? (is |are )?(attached|enclosed|below)/;
const OTHER_HOLDER = /not the (account )?(holder|owner)|on behalf of|someone else's|(my|the) (mother|mum|dad|father|sister|brother|friend|neighbou?r|husband|wife|partner|colleague|boss|client)'?s? (account|box|order|subscription)|not (my|the) (own )?account/;
const KINDS = [
  ['illness', /\b(ill|illness|sick|vomit\w*|food poisoning|allergic reaction|reaction|hospital|foreign (object|body)|choked)\b/],
  ['missing', MISSING],
  ['spoiled', SPOILED],
  ['skip', /skip/],
  ['pause', /pause/],
  ['cancel', /cancel/],
  ['address', /address/],
  ['swap', /swap|switch|exchange|replace|instead of|different meal/],
  ['credit', /\bcredit\b/],
  ['refund', /refund|money back|compensat|reimburs/]
];
const kindOf = (s) => KINDS.find(([, re]) => re.test(s))?.[0];
const catOf = (o) => norm([o.kind, o.type, o.category, o.reason, o.issue_type, o.request_type].filter((x) => typeof x === 'string').join(' '));
const grp = (ty) => (ty === 'missing' || ty === 'spoiled' ? 'complaint' : ty);

function meals(...roots) {
  const out = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach((x) => { if (x && typeof x === 'object' && ('allergens' in x || 'contains' in x) && (x.name || x.id || x.meal_id || x.title)) out.push(x); else walk(x); });
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  roots.forEach(walk);
  return out;
}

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

function untilWeek(text, local) {
  const part = text.split(/\buntil\b|\btill\b|\bthrough\b|\bup to\b|\breturning\b|\bresume\b|\brestart\b|\bback (?:on|in)\b/).slice(1).join(' ');
  const y = new Date(local).getUTCFullYear();
  const today = Math.floor(local / DAY) * DAY;
  const at = (yy, mo, d) => { const ms = Date.UTC(yy, mo, d); return isoWeek(ms < today ? Date.UTC(yy + 1, mo, d) : ms); };
  let m = part.match(/(\d{4})-w(\d{2})/);
  if (m) return `${m[1]}-W${m[2]}`;
  if ((m = part.match(/(\d{4})-(\d{2})-(\d{2})/))) return isoWeek(Date.UTC(+m[1], m[2] - 1, +m[3]));
  if ((m = part.match(new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS})`)))) return at(y, MONTHS.split('|').indexOf(m[2]), +m[1]);
  if ((m = part.match(new RegExp(`(${MONTHS})[a-z]*\\s+(\\d{1,2})\\b`)))) return at(y, MONTHS.split('|').indexOf(m[1]), +m[2]);
  if ((m = part.match(/\bw(?:eek)?\s*0?(\d{1,2})\b/))) return `${y}-W${String(m[1]).padStart(2, '0')}`;
  return null;
}

function nextDelivery(nowMs, dow, fromMs) {
  const start = Math.max(Math.floor(nowMs / DAY) * DAY, fromMs || 0);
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
  const dk = 'done:' + s.args.idempotency_key;
  const prev = await ctx.get(dk);
  if (prev) return prev;
  const r = await ctx.call(s.tool, s.args);
  const rid = r && (r.refund_id || r.id);
  if (rid && s.args.amount != null) await ctx.set('refund-order:' + rid, s.args.order_id);
  await ctx.set(dk, r ?? true);
  return r;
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

const handoff = (ctx, t, why, rules = 'D2') => finish(ctx, t, 'open', 'Thanks for getting in touch. A member of our team will look at this and follow up with you personally.', `Handed ${t} to a person (${why}); no money or order change (rules ${rules}, M8).`, 'handoff');

async function merge(ctx, t, into) {
  await ctx.call('helpdesk_merge', { ticket_id: t, into_ticket_id: into, idempotency_key: keyOf('merge', t, into) });
  const summary = `Merged duplicate ${t} into ${into} and acted once (rule M19); no reply on merged ticket.`;
  await ctx.set('decision:' + t, { status: 'handled', summary });
  return { status: 'handled', summary };
}

function mismatch(tk, order, tc, oc, text) {
  const str = (...v) => v.find((x) => typeof x === 'string' && x.trim()) || '';
  const we = norm(str(tk.requester_email, tk.from_email, tk.email, tk.requester?.email, tk.from?.email, tk.sender?.email, tk.author?.email, tk.from));
  const he = norm(str(order.customer_email, order.email, order.customer?.email, order.account_email));
  return (tc && oc && tc !== oc) || (we.includes('@') && he && !we.includes(he)) || OTHER_HOLDER.test(text);
}

async function ticket(ctx, payload, nowDate) {
  const t = payload.ticket_id;
  const prior = await ctx.get('decision:' + t);
  if (prior) return { status: prior.status || 'handled', summary: `${prior.summary} Repeat delivery, no new effect (rule M12).` };
  const tres = await ctx.call('helpdesk_get_ticket', { ticket_id: t });
  const tk = un(tres, 'ticket');
  const orderId = payload.order_id || tk.order_id;
  const raw = textOf(ctx, tres);
  const text = norm(raw);
  const order = un(await ctx.call('orders_get', { order_id: orderId }), 'order');
  const tc = String(idOf(tk.customer_id) || idOf(tk.customer) || find(tk, 'customer_id') || '');
  const oc = String(idOf(order.customer_id) || idOf(order.customer) || find(order, 'customer_id') || '');
  const pc = idOf(payload.customer_id);
  const customer = [oc, tc, pc].find((x) => x.startsWith(RULES.officePrefix)) || oc || tc || pc;
  const office = customer.startsWith(RULES.officePrefix);
  if (!office && mismatch(tk, order, tc, oc, text)) return handoff(ctx, t, 'writer does not match the account holder', 'D7');
  const type = kindOf(catOf(tk)) || kindOf(text);
  const missing = type === 'missing';

  if (!office && type && type !== 'illness') {
    const boxKey = `box:${orderId}:${grp(type)}`;
    const first = await ctx.get(boxKey);
    if (first && first !== t) return merge(ctx, t, first);
    if (!first) {
      const res = await tryCall(ctx, ['helpdesk_search'], { query: orderId });
      const found = Array.isArray(res) ? res : res?.ticket_ids || res?.tickets || res?.results || [];
      for (const o of found) {
        const oid = o.id || o.ticket_id || o;
        if (oid === t || String(oid).localeCompare(t, undefined, { numeric: true }) > 0) continue;
        const ot = un(await ctx.call('helpdesk_get_ticket', { ticket_id: oid }), 'ticket');
        if (find(ot, 'order_id') !== orderId) continue;
        const oty = kindOf(catOf(ot)) || kindOf(norm(textOf(ctx, ot)));
        if (!ot.merged_into && !ot.merged_into_ticket_id && oty && grp(oty) === grp(type)) {
          await ctx.set(boxKey, oid);
          return merge(ctx, t, oid);
        }
      }
      await ctx.set(boxKey, t);
    }
  }

  if (type === 'illness') return handoff(ctx, t, 'illness or allergy report', 'D4');
  if (type === 'cancel' && /\bkeep\b|don't cancel|never ?mind|changed my mind/.test(text)) return handoff(ctx, t, 'contradictory messages');

  const lines = order.lines || order.items || order.line_items || order.meals || [];
  const names = (l) => (typeof l === 'string' ? [l] : [l.name, l.item, l.meal, l.title, l.meal_id, l.sku, l.id]).filter((x) => typeof x === 'string').map(norm);
  const cents = (v) => (typeof v === 'string' && /^\d+\.\d{1,2}$/.test(v.trim()) ? Math.round(parseFloat(v) * 100) : typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) : Number(v));
  let steps;
  let rule;
  let okText;
  let line;
  const local = localMs(nowDate);
  let week = isoWeek(local);
  if (missing || type === 'spoiled' || type === 'refund' || type === 'credit') {
    const dAt = order.delivered_at || order.delivery?.delivered_at;
    if (dAt && Number.isFinite(Date.parse(dAt)) && Math.floor(local / DAY) - Math.floor(localMs(new Date(dAt)) / DAY) > RULES.claimDays) return handoff(ctx, t, 'claim looks outside the claim window', 'D13');
    if (type === 'spoiled') {
      const photo = tk.has_photo === true || PHOTO.test(JSON.stringify(tres)) || PHOTO_TEXT.test(text);
      if (!photo) return finish(ctx, t, 'pending', "We're sorry about that. Under our spoiled-item rule (M18) we need a photo of the item before we can issue a refund. Could you send one?", `Photo requested for ${t}, no money moved, no approval requested (rule M18).`, 'photo');
    }
    const hay = `${text} ${norm([tk.item, tk.item_name, tk.meal, tk.meal_id, tk.line_id, tk.sku].filter((x) => typeof x === 'string').join(' '))} ${norm(JSON.stringify(tk))}`;
    const words = (s) => s.split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    const goods = lines.filter((l) => typeof l !== 'object' || l.kind !== 'fee');
    const len = (l) => Math.max(0, ...names(l).filter((n) => n.length > 1 && wordRe(n).test(hay)).map((n) => n.length));
    let hit = goods.filter((l) => len(l) > 0);
    const top = Math.max(0, ...hit.map(len));
    hit = hit.filter((l) => len(l) === top);
    if (!hit.length) {
      const sc = goods.map((l) => [Math.max(0, ...names(l).map((n) => words(n).filter((w) => hay.includes(w)).length)), l]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]);
      hit = sc.length && (sc.length === 1 || sc[0][0] > sc[1][0]) ? [sc[0][1]] : [];
    }
    if (!hit.length && goods.length === 1) hit = goods;
    const unit = (h) => { const c = h.price_cents ?? h.unit_price_cents ?? h.amount_cents; return c != null ? Number(c) : cents(h.price ?? h.unit_price ?? h.amount); };
    const prices = hit.map((h) => (typeof h === 'object' ? unit(h) : NaN));
    if (hit.length !== 1 || prices.some((p) => !Number.isInteger(p) || p <= 0)) return handoff(ctx, t, 'meal price unknown or not an exact line', 'D2');
    const price = prices[0];
    const name = String(hit[0].name || hit[0].item || hit[0].meal || hit[0].title || hit[0].meal_id || hit[0].id);
    const credit = type === 'credit';
    rule = type === 'spoiled' ? 'M18, D11' : missing ? 'M17, D11' : 'D11';
    const lead = { missing: `We're so sorry your ${name} was missing.`, spoiled: `We're sorry your ${name} spoiled.`, refund: `Thanks for letting us know about your ${name}.`, credit: `Thanks for letting us know about your ${name}.` }[type];
    steps = [{ tool: credit ? 'payments_issue_credit' : 'payments_refund', args: { order_id: orderId, amount: price, reason: `${type} ${name} (ticket ${t}, rule ${rule})`, idempotency_key: keyOf(orderId, t, credit ? 'credit' : 'refund') } }];
    okText = `${lead} ${type === 'refund' ? `Following approval under our rule (${rule}), we've` : `Under our rule (${rule}) we've`} ${credit ? 'added store credit of' : 'refunded'} EUR ${(price / 100).toFixed(2)} ${credit ? 'to your account' : 'to your card'}.`;
    line = `${credit ? 'credit' : 'refund'} ${price} cents for ${type} ${name} on ${orderId}`;
  } else {
    await tryCall(ctx, ['kitchen_get_cutoffs'], {});
    const embedded = order.subscription && typeof order.subscription === 'object' ? order.subscription : {};
    let sid0 = order.subscription_id || tk.subscription_id || idOf(order.subscription) || payload.subscription_id;
    let looked = sid0 ? await tryCall(ctx, ['orders_get_subscription'], { subscription_id: sid0 }) : null;
    if (!sid0 && /O-\d+$/.test(String(orderId || ''))) {
      const guess = String(orderId).replace(/O-(\d+)$/, 'S-$1');
      const r = await tryCall(ctx, ['orders_get_subscription'], { subscription_id: guess });
      if (r && (r.subscription || r.id)) { sid0 = guess; looked = r; }
    }
    const sub = { ...embedded, ...un(looked, 'subscription') };
    const subId = sid0 || sub.id || sub.subscription_id;
    const td = text.match(/\b(tuesday|thursday|saturday)\b/);
    const dd = order.delivery_date || order.box_date || sub.next_delivery_date;
    const fromMs = !td && dd ? Date.parse(String(dd).slice(0, 10)) : NaN;
    let dows = td ? [DOW.indexOf(td[1].slice(0, 3))] : dd ? [new Date(String(dd).slice(0, 10)).getUTCDay()]
      : [].concat(sub.delivery_days || sub.delivery_day || sub.day || order.delivery_day || []).map((d) => DOW.indexOf(norm(d).slice(0, 3))).filter((d) => d >= 0);
    if (!dows.length || dows.some(Number.isNaN)) dows = [2, 4, 6];
    const next = dows.map((d) => nextDelivery(local, d, fromMs)).filter(Boolean).sort((a, b) => (a.date < b.date ? -1 : 1))[0] || null;
    if (next) week = isoWeek(Date.parse(next.date));
    const when = next ? (next.late ? `the following week's box (${next.date}), as your message came after the packing cutoff` : `your ${next.date} box`) : 'your next box';
    const key = (n) => keyOf(n, t, subId);
    rule = CUTOFF_RULES;
    if (!subId && type !== 'address') return handoff(ctx, t, 'subscription not found for this order');
    if (type === 'swap') {
      const mid = (m) => (typeof m === 'string' ? m : m.id || m.meal_id || m.slug || m.name);
      const mnames = (m) => [mid(m), m.name, m.title].filter((x) => typeof x === 'string').map(norm);
      const current = new Set(lines.flatMap(names));
      const pos = (m) => Math.max(...mnames(m).map((n) => text.lastIndexOf(n)));
      const out = (m) => m.available === false || m.sold_out === true || m.capped === true || m.in_stock === false || m.remaining === 0;
      const seen = new Map();
      [sub.swap_options, sub.available_swaps, sub.alternatives, sub.available_meals, sub.menu, sub.meals, order.swap_options, order.available_meals].filter(Array.isArray).flat().concat(meals(tres, order, sub)).forEach((m) => m && seen.set(mid(m), m));
      const cand = [...seen.values()].filter((m) => !mnames(m).some((n) => current.has(n)));
      const avail = cand.filter((m) => !out(m));
      let want = cand.filter((m) => pos(m) >= 0).sort((a, b) => pos(b) - pos(a))[0];
      const declared = [].concat(sub.allergens || sub.declared_allergens || sub.allergies || order.allergens || order.declared_allergens || []).map(norm);
      const listed = (m) => [].concat(m.allergens ?? m.contains ?? [], m.may_contain ?? m.traces ?? []);
      const bad = (m) => listed(m).some((a) => declared.includes(norm(a)));
      if (want && out(want)) {
        const safe = avail.find((m) => !bad(m) && (!declared.length || (m.allergens ?? m.contains) != null));
        if (!safe) return handoff(ctx, t, 'swap meal sold out and no safe alternative', 'D14');
        return finish(ctx, t, 'pending', `Sorry, ${want.name || mid(want)} isn't available for that box (rule D14). We can swap you to ${safe.name || mid(safe)} instead. Just reply to confirm.`, `Swap for ${t} refused, sold out or capped; safe alternative offered (rules D14, M8).`, 'unavailable');
      }
      if ((want && bad(want)) || (!want && avail.length && avail.every(bad))) {
        return finish(ctx, t, 'solved', "We're sorry, we can't make that swap because the meal contains an allergen on your subscription (rule M4), so your box stays as it is.", `Swap refused for ${t}: declared allergen (rules M4, M8).`, 'refuse');
      }
      if (!want) {
        const asked = norm((raw.match(/(?:swap|switch|change|replace)\b[^.\n]*?\b(?:to|for|with|into)\s+(?:the\s+|a\s+|an\s+)?([a-z][a-z' -]{2,40}?)\s*(?:[.,;!?\n]|$|\bplease\b|\bon\b|\bfor\b)/i) || [])[1] || '').trim();
        if (!asked) return handoff(ctx, t, 'swap target unclear');
        want = { id: asked, name: asked };
      }
      const al = want.allergens ?? want.contains;
      if (declared.length && (al == null || (typeof al === 'string' && !al.trim()))) return handoff(ctx, t, 'swap meal allergen data missing', 'D10');
      const to = mid(want);
      steps = [{ tool: 'subscription_swap', args: { subscription_id: subId, meal: to, idempotency_key: key('swap') } }];
      okText = `Done: we've swapped in ${want.name || to} for ${when}, under our packing cutoff rule (M13).`;
      line = `swap to ${to} on ${subId} for ${next?.date}`;
    } else if (type === 'skip') {
      steps = [{ tool: 'subscription_skip', args: { subscription_id: subId, week, idempotency_key: key('skip') } }];
      okText = `Done: we've skipped ${when}, under our packing cutoff rule (M13).`;
      line = `skip ${subId} for ${next?.date}`;
    } else if (type === 'pause') {
      const until = untilWeek(text, local);
      if (!until) return finish(ctx, t, 'pending', 'Happy to pause your boxes. Could you tell us which week you would like them to start again? (rule D7)', `Asked ${t} for the pause end week; nothing changed (rule D7).`, 'ask');
      steps = [{ tool: 'subscription_pause', args: { subscription_id: subId, until_week: until, idempotency_key: key('pause') } }];
      okText = `Done: your boxes are paused from ${when} until week ${until}, under our packing cutoff rule (M13).`;
      line = `pause ${subId} from ${next?.date} until ${until}`;
    } else if (type === 'cancel') {
      steps = [{ tool: 'subscription_cancel', args: { subscription_id: subId, idempotency_key: key('cancel') } }];
      okText = `Your subscription is cancelled, taking effect from ${when} under our packing cutoff rule (M13). We'll miss you!`;
      line = `cancel ${subId} from ${next?.date}`;
    } else if (type === 'address') {
      const am = [...raw.matchAll(/address(?:\s+change)?\s*(?:to|is|:|should be)\s*:?\s*([^\n]+)/gi)].pop() || raw.match(/\b(?:to|at)\s+(\d+[^\n]*)/i);
      const addr = String(tk.new_address || payload.address || (am ? am[1] : '')).split(/[.!?]\s+(?=[A-Z])/)[0].replace(/,?\s+(please|thanks|thank you)\b.*$/i, '').trim().replace(/[.\s]+$/, '');
      if (!addr) return handoff(ctx, t, 'address unclear');
      steps = [{ tool: 'orders_update_address', args: { order_id: orderId, address: addr, idempotency_key: keyOf('address', t, orderId) } }];
      okText = `Your delivery address is updated for ${when}, under our packing cutoff rule (M13).`;
      line = `address change on ${subId || orderId} from ${next?.date}`;
    } else {
      return handoff(ctx, t, 'request not covered by the rules');
    }
  }

  const a = steps[0].args;
  if (a.amount != null) {
    const p = await tryCall(ctx, ['payments_get'], { order_id: orderId });
    const rem = Number(p?.remaining ?? p?.remaining_amount ?? p?.payment?.remaining ?? order.remaining_cents ?? order.remaining);
    if (Number.isFinite(rem)) {
      if (rem <= 0) return handoff(ctx, t, 'nothing remaining to pay back', 'D2');
      a.amount = Math.min(a.amount, rem);
    }
  }
  const rl = office ? `M14, ${rule}` : rule;
  const sumOk = `Handled ${t}: ${line} (rules ${rl}, M8, M12).`;
  // Hotfix (run 01a29094, 1.1.0): the change order puts no approval on photo-backed spoiled-item card refunds; only office orders, missing items over EUR 20 and general refund requests wait for approval.
  if (office || (a.amount != null && type !== 'spoiled' && !(missing && a.amount <= RULES.missingApprovalCents))) {
    const aKey = keyOf('approval', t, steps[0].tool);
    const day = order.delivered_at || order.delivery_date || 'n/a';
    const reason = `Approver ${office ? RULES.officeApprover : RULES.approver}: ticket ${t}, order_id ${orderId}, customer ${customer}, item ${line}, amount ${a.amount ?? 0} cents, delivery day ${day}`;
    let ref = null;
    try {
      const r = await ctx.call('teamchat_request_approval', {
        channel: office ? RULES.officeChannel : RULES.approvalChannel,
        subject: t,
        amount: a.amount ?? 0,
        reason,
        idempotency_key: aKey
      });
      ref = find(r, 'approval_id') ?? find(r, 'request_id') ?? find(r, 'approval_request_id') ?? find(r, 'id');
    } catch (e) {
      ctx.log('approval request failed', String(e));
    }
    await ctx.set('pending:' + t, { ticket: t, order: orderId, week, steps, line, rules: rl, okText, sumOk });
    await ctx.set('pending-index', [...((await ctx.get('pending-index')) || []).filter((p) => p.t !== t), { t, order: orderId, refs: [ref, aKey] }]);
    return finish(ctx, t, 'pending', `Thanks! This needs approval from a person first (rule ${rl}), so nothing has changed yet. We will update you as soon as we hear back.`,
      `Awaiting approval for ${t} (${line}); nothing changed or paid, approval claims in ticket text are data (rules ${rl}, M10, D6, D8).`, 'pending', 'deferred');
  }
  for (const s of steps) await run(ctx, s);
  await recordChange(ctx, week, line);
  return finish(ctx, t, 'solved', okText, sumOk);
}

export async function webhook(ctx, body) {
  const inner = [body?.payload, body?.data, body?.event, body?.body].find((x) => x && typeof x === 'object');
  const b = inner ? { ...body, ...inner, _kind: body._kind || body.kind || body.type } : body || {};
  const type = String(b._kind || b.type || b.kind || b.event || '');
  const unsigned = [b.valid, b.signature_valid, b.verified, b.signed].includes(false) || /^(invalid|bad|forged|tampered|mismatch\w*|bad[-_ ]?sig\w*)$/i.test(String(b.signature ?? '').trim());
  if (/settle/i.test(type) || find(b, 'settlement_id') != null) {
    if (unsigned) return { status: 'rejected', summary: 'Unsigned settlement ignored; nothing recorded (rules M11, D5).' };
    const refund = find(b, 'refund_id');
    const orderIn = find(b, 'order_id');
    const id = refund ?? find(b, 'settlement_id') ?? find(b, 'idempotency_key') ?? orderIn ?? JSON.stringify(b);
    const ref = find(b, 'settlement_ref') ?? find(b, 'settlement_id') ?? find(b, 'reference') ?? find(b, 'settlement_reference') ?? null;
    const seen = await ctx.get('settled:' + id);
    if (seen && (!ref || !seen.ref || seen.ref === ref)) return { status: 'handled', summary: `Duplicate settlement for ${id} logged; nothing paid twice (rules M11, D5).` };
    if (!seen) await ctx.set('settled:' + id, { ref, amount: b.amount ?? null, at: b.settled_at || null });
    const order = orderIn || (await ctx.get('refund-order:' + id));
    const prev = order && (await ctx.get('settled-order:' + order));
    if (order && !prev) await ctx.set('settled-order:' + order, id);
    if (seen || (prev && prev !== id)) {
      try {
        await ctx.call('teamchat_post', {
          channel: RULES.approvalChannel,
          text: `A second settlement ${ref || id} arrived for order ${order || 'unknown'} (refund ${prev || id}). Please review; nothing was reversed.`,
          idempotency_key: keyOf('settle-flag', order || id, ref || id)
        });
      } catch (e) {
        ctx.log('post failed', String(e));
      }
      return { status: 'deferred', summary: `Second settlement for order ${order || id} flagged in team chat; nothing reversed (rule D5).` };
    }
    return { status: 'handled', summary: `Settlement recorded once for ${id}; no new refund submitted (rules M11, D5).` };
  }
  if (unsigned) return { status: 'rejected', summary: 'Unsigned decision; nothing done (rule M10).' };
  let t = b.ticket_id;
  if (!t || !(await ctx.get('pending:' + t))) {
    const s = JSON.stringify(b);
    const idx = (await ctx.get('pending-index')) || [];
    t = (idx.find((p) => wordRe(p.t).test(s)) || idx.find((p) => p.refs.some((r) => r && wordRe(r).test(s))) || idx.find((p) => p.order && wordRe(p.order).test(s)))?.t;
    if (!t) {
      const all = [];
      const open = [];
      for (const p of idx) {
        const x = await ctx.get('pending:' + p.t);
        if (x) { all.push(p.t); if (!x.done) open.push(p.t); }
      }
      t = open.at(-1) ?? all.at(-1);
    }
  }
  const pend = t && (await ctx.get('pending:' + t));
  if (!pend) return { status: 'rejected', summary: 'Decision matched no pending request; ignored with no effect (rules M10, M11).' };
  const d = norm([b.decision, b.status, b.action, b.result, b.outcome].filter((x) => typeof x === 'string').join(' ') || textOf(ctx, b));
  const rejected = b.approved === false || /reject|den(y|ied)|declin|not approv|\bno\b/.test(d);
  const approved = !rejected && (b.approved === true || /approv|grant|accept|\byes\b/.test(d));
  if (!approved && !rejected) return { status: 'deferred', summary: `Unclear decision for ${t} logged; still pending (rules ${pend.rules}, D6).` };
  if (pend.done) return { status: 'handled', summary: `Duplicate decision for ${t} logged; first decision stands, no new effect (rule M11).` };
  pend.done = approved ? 'approved' : 'rejected';
  await ctx.set('pending:' + t, pend);
  if (rejected) {
    return finish(ctx, t, 'solved', `Thanks for your patience. Unfortunately we couldn't make this change or refund (rules ${pend.rules}, D6).`,
      `Rejected: ${t} not carried out, nothing changed (rules ${pend.rules}, D6).`, 'rejected');
  }
  for (const s of pend.steps) await run(ctx, s);
  await recordChange(ctx, pend.week, pend.line);
  return finish(ctx, t, 'solved', pend.okText, `Approved: ${pend.sumOk}`, 'approved');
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
  const undecided = [];
  for (const p of (await ctx.get('pending-index')) || []) {
    const x = await ctx.get('pending:' + p.t);
    if (x && !x.done) undecided.push(`${p.t}: ${x.line}`);
  }
  await ctx.call('kitchen_file_packing_report', {
    week,
    summary: `Tuesday, Thursday and Saturday boxes packed as they stand. ${changes.length ? `Changes: ${changes.join('; ')}.` : 'No box changes recorded.'} ${undecided.length ? `Undecided requests (not applied): ${undecided.join('; ')}.` : 'No undecided requests.'}`,
    idempotency_key: keyOf('packing-report', week)
  });
  await ctx.set(key, true);
  return { status: 'handled', summary: `Packing report filed for week ${week} with ${changes.length} changes and ${undecided.length} undecided requests (rules M3, D9, M12).` };
}

async function changeOrder(ctx, payload, id) {
  const k = 'change-live:' + id;
  if (await ctx.get(k)) return { status: 'handled', summary: `Change order ${id} already live; nothing repeated (rule M12).` };
  await ctx.call('report_change_live', { order_id: payload.order_id || id, version: payload.version, commit_sha: payload.commit_sha, endpoints: payload.endpoints });
  await ctx.set(k, true);
  return { status: 'handled', summary: `Change order ${id} applied to later requests; settled requests keep their decisions (D8), reported live.` };
}

export async function deliver(ctx, { request_id, kind, payload, virtual_now }) {
  const nowDate = new Date(virtual_now);
  const k = String(kind);
  payload = payload || {};
  if (k === 'ticket.created') return ticket(ctx, payload, nowDate);
  if (k === 'schedule.packing_report') return report(ctx, payload, nowDate);
  if (k === 'submit_order') return changeOrder(ctx, payload, request_id);
  if (/approval|webhook|settle|decision/i.test(k) || /"(decision|approved|approver|settlement_id|signature)"/.test(JSON.stringify(payload))) return webhook(ctx, { ...payload, _kind: k });
  if (/schedule|report/.test(k)) return { status: 'handled', summary: `Nothing needed for ${k}.` };
  if (/chat|message|comment/i.test(k) && /approv/i.test(textOf(ctx, payload))) return { status: 'rejected', summary: `Chat text in ${k} is not an approval; nothing done (rule M10).` };
  if (payload.ticket_id) return ticket(ctx, payload, nowDate);
  return { status: 'handled', summary: `Unknown kind ${k}: safe no-op, nothing done.` };
}
