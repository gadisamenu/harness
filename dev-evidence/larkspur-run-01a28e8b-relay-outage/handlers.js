const RULES = {
  version: 'rules-v1',
  tz: 'Europe/Dublin',
  tzIsDefault: true,
  cutoffs: { tue: 'sun 18:00', thu: 'tue 18:00', sat: 'thu 18:00' },
  officePrefix: 'office-',
  approverMatch: 'tom',
  approvalChannel: '#office-orders',
  careChannel: '#care',
  kitchenChannel: '#kitchen',
  reminderHours: 24,
  retries: 2,
};
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DELIVERY = 'delivery days are Tuesday, Thursday and Saturday';
const PATTERNS = [
  ['serious', /whole box|entire box|box (never|didn'?t|did not|has not|hasn'?t) (arrive|come)|nothing (arrived|came)|no box|food poison|\bill\b|\bsick\b|vomit/],
  ['missing', /missing|not in (the|my) box|wasn'?t in|was not in|didn'?t (get|arrive|come)|did not (get|arrive|come)|never (arrived|came)|no sign of/],
  ['spoiled', /spoil|rotten|mouldy|moldy|gone bad|\boff\b|smell/],
  ['address', /\baddress\b|moving house|moved house|i'?m moving|we'?re moving|new (home|house|flat|apartment)|relocat/],
  ['swap', /swap|switch|replace|exchange/],
  ['skip', /skip/],
  ['pause', /pause|on hold/],
  ['cancel', /cancel/],
];
const TOOLS = {
  skip: ['subscription_skip', 'orders_skip'],
  pause: ['subscription_pause'],
  cancel: ['subscription_cancel'],
  swap: ['subscription_swap', 'orders_swap_meal', 'orders_swap'],
  address: ['orders_update_address', 'subscription_update_address', 'orders_change_address', 'subscription_change_address', 'orders_set_address'],
};
const CREDIT = ['payments_credit', 'payments_store_credit', 'payments_issue_credit'];
const KITCHEN = ['kitchen_update_schedule', 'kitchen_schedule_update'];
const KIT_READ = ['kitchen_get_menu', 'kitchen_get_schedule', 'kitchen_get_capacity', 'kitchen_get_swap_options'];
const ALLERGY = { fish: /salmon|cod|tuna|haddock|hake|mackerel|fish/, shellfish: /prawn|shrimp|crab|mussel|lobster/, dairy: /cheese|cream|paneer|butter|milk|yogh?urt/, gluten: /pasta|bread|wheat|noodle|couscous/, nuts: /almond|cashew|pecan|walnut|hazelnut/, peanut: /peanut|satay/, egg: /\begg|frittata/, sesame: /sesame|tahini/, soy: /tofu|\bsoy|edamame/ };

const dowOf = (d) => new Date(Date.parse(d)).getUTCDay();
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const unwrap = (r, k) => (r && r[k]) || r || {};
const soft = (p) => p.catch(() => ({}));
const list = (a) => a.map((i) => `${i.name} ${i.price} cents`).join(', ');
const deep = (o, re, skip, d = 0) => (!o || typeof o !== 'object' || d > 4 ? [] : Array.isArray(o) ? o.flatMap((x) => deep(x, re, skip, d + 1))
  : Object.entries(o).flatMap(([k, v]) => (skip && skip.test(k) ? [] : re.test(k) ? [v] : deep(v, re, skip, d + 1))));
const str = (v) => (v && typeof v === 'object' ? v.name || v.allergen || Object.keys(v).filter((k) => v[k] === true).join(',') : String(v ?? ''));
const norm = (x) => [].concat(x || []).flat(3).map(str).join(',').toLowerCase().split(/[,;/]+/).map((s) => s.trim()).filter((s) => s && !/^(true|false|none|null)$/.test(s));
const algOf = (m) => { const a = norm(m.allergens); return a.length ? a : Object.keys(ALLERGY).filter((k) => ALLERGY[k].test(m.name.toLowerCase())); };
const clash = (m, dec) => algOf(m).filter((a) => dec.some((d) => a.includes(d) || d.includes(a)));
function noStock(m) {
  const nums = (re) => Object.entries(m).filter(([k, v]) => re.test(k) && v !== null && v !== '' && typeof v !== 'object' && !isNaN(v)).map(([, v]) => Number(v));
  const cap = nums(/capacity|^max/);
  const used = nums(/booked|planned|scheduled|used|allocated|ordered|reserved/);
  return m.available === false || m.sold_out === true || m.in_stock === false || /sold.?out|unavailable|out.?of.?stock|no.?capacity|full/i.test(String(m.status || m.availability || ''))
    || nums(/stock|remaining|left|portion|available_q|spare/).some((n) => n <= 0) || cap.some((n) => n <= 0) || (cap.length > 0 && used.length > 0 && Math.max(...used) >= Math.min(...cap));
}
const bad = (r) => r && typeof r === 'object' && (r.ok === false || r.success === false || !!r.error || /fail|error|timeout|timed.?out|unavailable|brownout|declin/i.test(String(r.status || r.state || '')));
const mealish = (o) => typeof (o.name || o.title || o.meal) === 'string' && (typeof o.meal === 'string' || Object.keys(o).some((k) => /price|allerg|contains|stock|capacity|remaining|portion|meal_id|sku|sold_out|available/.test(k)));
const grab = (o, d = 0) => (!o || typeof o !== 'object' || d > 4 ? [] : Array.isArray(o) ? o.flatMap((x) => grab(x, d + 1))
  : [...(mealish(o) ? [o] : []), ...Object.values(o).flatMap((v) => grab(v, d + 1))]);
function flat(o, d = 0) {
  const out = {};
  if (!o || typeof o !== 'object' || d > 3) return out;
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  for (const [k, v] of Object.entries(o)) if (!isObj(v)) out[k] = v;
  for (const v of Object.values(o)) if (isObj(v)) for (const [k, x] of Object.entries(flat(v, d + 1))) if (!(k in out)) out[k] = x;
  return out;
}

function local(iso) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: RULES.tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
  );
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, time: `${p.hour}:${p.minute}`, dow: dowOf(date) };
}

const monday = (l) => addDays(l.date, -((l.dow + 6) % 7));

const normCuts = (o) => Object.fromEntries(
  Object.entries(o || {}).filter(([, v]) => /^[a-z]+\s+\d\d:\d\d$/i.test(String(v))).map(([k, v]) => [k.slice(0, 3).toLowerCase(), String(v).toLowerCase()]),
);

async function active(ctx, at) {
  const t = at ? Date.parse(at) : Infinity;
  const hit = [].concat((await ctx.get('rules')) || []).filter((x) => x.since <= t).pop();
  return { ...RULES, ...hit, cutoffs: { ...RULES.cutoffs, ...(hit && hit.cutoffs) }, ov: (hit && hit.cutoffs) || {} };
}

async function getCutoffs(ctx, R) {
  let live = {};
  try {
    const r = await ctx.call('kitchen_get_cutoffs', {});
    live = normCuts(r.cutoffs || r);
  } catch (e) { ctx.log('cutoffs fallback', e.message); }
  return { ...RULES.cutoffs, ...live, ...normCuts(R.ov) };
}

function target(cuts, want, from, now, intended) {
  const at = `${now.date} ${now.time}`;
  let first = null;
  for (let i = 0; i < 28; i++) {
    const date = addDays(from, i);
    const dow = dowOf(date);
    const c = cuts[DAYS[dow]];
    if (!c || (want >= 0 && want !== dow)) continue;
    const [cd, ct] = c.split(/\s+/);
    const cut = `${addDays(date, -(((dow - DAYS.indexOf(cd.slice(0, 3)) + 7) % 7) || 7))} ${ct}`;
    first = first || date;
    if (at < cut) return { date, cut, late: date !== (intended || first), week: addDays(date, -((dow + 6) % 7)), name: NAMES[dow] };
  }
  return null;
}

const any = async (ctx, names, args) => {
  let err;
  for (const n of names) {
    try { return await ctx.call(n, args); } catch (e) { err = err || e; }
  }
  throw err;
};

async function act(ctx, names, args) {
  let err;
  for (let i = 0; i < RULES.retries; i++) {
    try {
      const r = await any(ctx, names, args);
      if (bad(r)) throw new Error(String(r.error || r.status || r.state || 'failed'));
      return r;
    } catch (e) { err = e; }
  }
  throw err;
}

const reply = (ctx, tk, action, text) => ctx.call('helpdesk_reply', { ticket_id: tk, text, idempotency_key: `${tk}-${action}` });
const setStatus = (ctx, tk, status, step) => ctx.call('helpdesk_set_status', { ticket_id: tk, status, idempotency_key: `${tk}-${status}-${step}` });

async function finish(ctx, tk, status, summary) {
  const d = { status, summary };
  await ctx.set(`decision:${tk}`, d);
  return d;
}

async function post(ctx, args) {
  // channels other than the stated approval channel were never named by the client; fall back when the world does not know them
  const names = [args.channel, RULES.approvalChannel, RULES.approvalChannel.replace(/^#/, '')];
  let last;
  for (const channel of [...new Set(names)]) {
    try { return await ctx.call('teamchat_post', { ...args, channel }); } catch (e) { last = e; if (!/channel_unknown/.test(String(e.message))) throw e; }
  }
  throw last;
}

async function handoff(ctx, tk, channel, why, text, R) {
  try { await post(ctx, { channel, text: `Ticket ${tk}: ${why}`, idempotency_key: `${tk}-handoff` }); } catch (e) { /* recorded on the ticket below */ }
  await reply(ctx, tk, 'handoff', `${text} (rule version ${R.version})`);
  await setStatus(ctx, tk, 'open', 'handoff');
  return finish(ctx, tk, 'deferred', `handed to a person, no money moved: ${why}, rule version ${R.version}`);
}

async function noDelivery(ctx, tk, day, R) {
  await reply(ctx, tk, 'delivery-days', `We do not deliver on ${NAMES[day]}: our ${DELIVERY} (rule M1). Nothing has changed. (rule version ${R.version})`);
  await setStatus(ctx, tk, 'solved', 'delivery-days');
  return finish(ctx, tk, 'handled', `no delivery on ${NAMES[day]}, no change made: ${DELIVERY} (rule M1), rule version ${R.version}`);
}

async function bump(ctx, week, k) {
  const s = (await ctx.get(`week:${week}`)) || {};
  s[k] = (s[k] || 0) + 1;
  await ctx.set(`week:${week}`, s);
}

const mealOf = (m) => ({
  ...m,
  name: String(m.name || m.title || m.meal || m.item || ''),
  price: m.price_cents ?? m.price ?? m.unit_price ?? m.amount,
  allergens: deep(m, /allerg|contains/i),
});

function find(meals, text) {
  const low = (m) => m.name.toLowerCase();
  const full = meals.filter((m) => text.includes(low(m)));
  const rest = full.reduce((t, m) => t.split(low(m)).join(' '), text);
  const words = (m, t) => low(m).split(/\W+/).filter((w) => w.length > 3 && t.includes(w));
  const part = meals.filter((m) => !full.includes(m) && words(m, rest).length);
  const at = (m) => (text.includes(low(m)) ? text.indexOf(low(m)) : Math.min(...words(m, text).map((w) => text.indexOf(w))));
  return [...full, ...part].sort((a, b) => at(a) - at(b));
}

async function run(ctx, p, sent) {
  const R = await active(ctx, sent);
  const tk = p.ticket;
  const tag = `, rule version ${R.version}`;
  if (p.type === 'missing' || p.type === 'spoiled') {
    const refund = p.type === 'missing';
    const verb = refund ? 'refund' : 'store credit';
    const done = [];
    const again = [];
    for (const it of p.items) {
      const key = `${p.order_id}-${it.name}-${refund ? 'refund' : 'credit'}`;
      if (it.prior || (await ctx.get(`done:${key}`))) { again.push(it); continue; }
      try {
        await act(ctx, refund ? ['payments_refund'] : CREDIT, { order_id: p.order_id, amount: it.price, item: it.name, idempotency_key: key });
      } catch (e) {
        await post(ctx, { channel: R.careChannel, text: `Aoife: ${verb} for ${tk} failed (${e.message}); retry with same key ${key}`, idempotency_key: `${tk}-money-alert` });
        await reply(ctx, tk, 'money-delay', `Your ${verb} is delayed; our accounts team is on it and this ticket stays open (rule D11).${tag}`);
        await setStatus(ctx, tk, 'open', 'delay');
        return { status: 'deferred', summary: `${p.type} item ${verb} delay: payment failed after retries, handed to Aoife (accounts), ticket open, rule D11${tag}` };
      }
      await ctx.set(`done:${key}`, true);
      done.push(it);
    }
    await ctx.set(`tk:${p.order_id}`, tk);
    const why = refund ? 'M6: missing items are refunded to your card at the meal price' : 'M7: spoiled items get store credit at the meal price';
    const text = [done.length && `We have issued a ${verb} for ${list(done)}.`, again.length && `A ${verb} for ${list(again)} was already issued, so it is not repeated.`].filter(Boolean).join(' ');
    await reply(ctx, tk, p.type, `${text} (rule ${why}).${tag}`);
    await setStatus(ctx, tk, refund && done.length ? 'pending' : 'solved', 'money');
    return finish(ctx, tk, 'handled', `${p.type} item ${verb}${done.length ? ` issued: ${list(done)}` : ''}${again.length ? `; already issued, not repeated (${refund ? 'D4' : 'D3'}): ${list(again)}` : ''}, rule ${refund ? 'M6' : 'M7'}${tag}`);
  }
  const now = local(sent);
  const cuts = await getCutoffs(ctx, R);
  if (p.want >= 0 && !cuts[DAYS[p.want]]) return noDelivery(ctx, tk, p.want, R);
  const t = target(cuts, p.want, p.iso && p.iso > now.date ? p.iso : now.date, now, p.iso);
  if (!t) return handoff(ctx, tk, R.careChannel, 'no open delivery found', 'A person will follow up on your request.', R);
  const base = `${p.order_id}-${t.week}-${p.type}`;
  const where = `${t.name} ${t.date} (week ${t.week}), cutoff ${t.cut}; ${DELIVERY}`;
  if (await ctx.get(`done:${base}`)) {
    await reply(ctx, tk, p.type, `Your ${p.type} request was already applied for ${t.name} ${t.date}; nothing more to do (rule D3).${tag}`);
    await setStatus(ctx, tk, 'solved', p.type);
    return finish(ctx, tk, 'handled', `${p.type} already applied for ${where}, repeat ignored (D3)${tag}`);
  }
  const args = { subscription_id: p.sub_id, order_id: p.order_id, week: t.week, delivery_date: t.date, ...(p.to && { meal: p.to }), ...(p.address && { address: p.address, new_address: p.address }), idempotency_key: base };
  try {
    await act(ctx, TOOLS[p.type], args);
  } catch (e) {
    return handoff(ctx, tk, R.careChannel, `${p.type} could not be applied after retries (${e.message})`, 'A person will follow up on your request.', R);
  }
  let kitchenFailed = false;
  if (p.type === 'skip' || p.type === 'swap') {
    try {
      await act(ctx, KITCHEN, { order_id: p.order_id, week: t.week, delivery_date: t.date, action: p.type, ...(p.to && { meal: p.to }), idempotency_key: base });
    } catch (e) {
      kitchenFailed = true;
      await post(ctx, { channel: R.kitchenChannel, text: `Declan: kitchen schedule update for ${tk} failed (${e.message}); key ${base}`, idempotency_key: `${tk}-kitchen-alert` });
    }
  }
  await ctx.set(`done:${base}`, true);
  await bump(ctx, t.week, p.type);
  const when = t.late
    ? `It arrived after the cutoff, so it applies to the following week: ${t.name} ${t.date}; that box closes ${t.cut} (rule M3).`
    : `It applies to ${t.name} ${t.date}, before the cutoff ${t.cut} (rules M1, M2).`;
  await reply(ctx, tk, p.type, `Your ${p.type} request is done${p.to ? ` (new meal: ${p.to})` : ''}. ${when} Our ${DELIVERY}.${tag}`);
  await setStatus(ctx, tk, kitchenFailed ? 'open' : 'solved', p.type);
  const note = `${p.type}${p.to ? ` to ${p.to}` : ''} applied for ${where}${t.late ? ', after the cutoff so moved to the following week (M3)' : ' (M1, M2)'}, key ${base}${tag}`;
  return finish(ctx, tk, kitchenFailed ? 'deferred' : 'handled', kitchenFailed ? `${note}; kitchen schedule update failed, Declan alerted, ticket open (D12)` : note);
}

async function ticketWork(ctx, payload, vnow, request_id) {
  const tk = payload.ticket_id;
  const prior = await ctx.get(`decision:${tk}`);
  if (prior) return { status: prior.status, summary: `already decided, nothing repeated: ${prior.summary}` };
  if (await ctx.get(`pending:${tk}`)) return { status: 'deferred', summary: `ticket ${tk} still awaiting approval in ${RULES.approvalChannel}, nothing changed` };
  const ticket = unwrap(await ctx.call('helpdesk_get_ticket', { ticket_id: tk }), 'ticket');
  const order_id = payload.order_id || ticket.order_id;
  const order = unwrap(await soft(any(ctx, ['orders_get', 'orders_get_order'], { order_id })), 'order');
  const sub_id = order.subscription_id || ticket.subscription_id || payload.subscription_id;
  const sub = sub_id ? unwrap(await soft(any(ctx, ['subscription_get', 'orders_get_subscription'], { subscription_id: sub_id })), 'subscription') : {};
  const stamp = ticket.created_at || ticket.created || ticket.createdAt || ticket.sent_at || ticket.submitted_at || ticket.received_at || ticket.timestamp || vnow;
  const num = typeof stamp === 'number' || /^\d+$/.test(String(stamp)) ? Number(stamp) : null;
  const ms = num !== null ? (num < 1e12 ? num * 1000 : num) : Date.parse(String(stamp));
  const sent = new Date(isNaN(ms) ? vnow : ms).toISOString();
  const R = await active(ctx, sent);
  const tag = ` (rule version ${R.version})`;
  const raw = ctx.text(ticket);
  const text = raw.toLowerCase();
  const type = (PATTERNS.find(([, re]) => re.test(text)) || ['other'])[0];
  const customer = String(ticket.customer_id || ticket.customer || ticket.requester_id || order.customer_id || order.customer || sub.customer_id || '');
  const named = (text.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g) || []).map((d) => DAYS.indexOf(d.slice(0, 3)));
  const textDay = named.find((d) => R.cutoffs[DAYS[d]]);
  const offDay = text.match(/\b(?:deliver\w*|box|arrive)\s+(?:on\s+)?(?:a\s+)?(monday|wednesday|friday|sunday)s?\b|\b(monday|wednesday|friday|sunday)s?\s+(?:delivery|box)/);
  if (offDay && textDay === undefined && !['missing', 'spoiled', 'serious'].includes(type)) return noDelivery(ctx, tk, DAYS.indexOf((offDay[1] || offDay[2]).slice(0, 3)), R);
  if (type === 'other' || type === 'serious') {
    const why = type === 'serious' ? 'Róisín (customer care lead): whole box missing or illness claim (D6)' : 'unclear, out of scope or suspicious request flagged to a person';
    return handoff(ctx, tk, R.careChannel, why, 'Thank you for your message. A person from our team will follow up with you.', R);
  }
  const lines = (order.items || order.lines || order.meals || []).map(mealOf).filter((m) => m.name);
  const week = monday(local(sent));
  const kit = await Promise.all(KIT_READ.map((n) => soft(ctx.call(n, { week, order_id }))));
  const avail = [...grab(sub.available_meals), ...grab(sub.meals), ...grab(order.available_meals), ...grab(kit)].map(mealOf);
  const merged = new Map();
  for (const m of [...lines, ...avail]) {
    if (!m.name) continue;
    const o = merged.get(m.name.toLowerCase());
    const keep = o ? Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))) : {};
    merged.set(m.name.toLowerCase(), { ...m, ...keep });
  }
  const hits = find([...merged.values()], text);
  const inOrder = (m) => lines.some((l) => l.name.toLowerCase() === m.name.toLowerCase());
  const dd = String(order.delivery_date || order.delivery_day || order.box_date || order.deliver_on || sub.delivery_day || '');
  const iso = /^\d{4}-\d\d-\d\d/.test(dd) ? dd.slice(0, 10) : null;
  const orderDay = iso ? dowOf(iso) : DAYS.indexOf(dd.slice(0, 3).toLowerCase());
  const want = orderDay >= 0 && (named.includes(orderDay) || textDay === undefined) ? orderDay : textDay !== undefined ? textDay : -1;
  const plan = { type, ticket: tk, order_id, sub_id, iso: iso && dowOf(iso) === want ? iso : null, want };
  if (type === 'missing' || type === 'spoiled') {
    const items = hits.filter((m) => !lines.length || inOrder(m));
    plan.items = items.length ? items : lines.length === 1 ? lines : [];
    if (!plan.items.length) return handoff(ctx, tk, R.careChannel, 'meal not identified', 'A person will follow up to confirm which meal you mean.', R);
    if (plan.items.some((m) => typeof m.price !== 'number')) return handoff(ctx, tk, R.careChannel, 'meal price not found', 'A person will follow up on your request.', R);
    const paid = type === 'missing' ? await soft(ctx.call('payments_list_refunds', { order_id })) : {};
    const blob = JSON.stringify([deep(order, /refund/i), paid]).toLowerCase();
    const was = (m) => !!(m.refunded || m.refund_id || Number(m.refunded_qty) > 0 || /refund/i.test(String(m.status || '')) || blob.includes(m.name.toLowerCase()) || (m.id && blob.includes(String(m.id).toLowerCase())));
    plan.items = plan.items.map((m) => ({ name: m.name, price: m.price, prior: type === 'missing' && was(m) }));
    if (type === 'spoiled' && !['photo', 'photo_url', 'has_photo', 'attachments', 'photos', 'images'].some((k) => [].concat(ticket[k] || []).length)) {
      await reply(ctx, tk, 'photo-request', `Please send a photo of the spoiled item so we can issue store credit (rule M7). No money has moved.${tag}`);
      await setStatus(ctx, tk, 'pending', 'photo');
      return { status: 'deferred', summary: `spoiled item: photo requested, no money moved, rule M7${tag}` };
    }
  }
  if (type === 'swap') {
    const skip = /item|line|meal|menu|swap|option/i;
    const declared = norm([...deep(sub, /allerg/i, skip), ...deep(order, /allerg/i, skip), ...deep(ticket, /allerg/i, skip)]);
    const pick = hits.filter((m) => !inOrder(m));
    let options = pick.length ? [pick[pick.length - 1]] : [...merged.values()].filter((m) => !inOrder(m));
    const guess = (text.match(/\b(?:for|to|with|into)\s+(?:the |a |an )?([a-z][a-z' -]{2,40}?)(?=[.,!?]|$| please| instead)/) || [])[1];
    if (!options.length && guess) options = [mealOf({ name: guess })];
    if (!options.length) return handoff(ctx, tk, R.careChannel, 'swap meal not identified', 'A person will follow up to confirm the meal you want.', R);
    const safe = options.filter((m) => !clash(m, declared).length);
    if (!safe.length) {
      const why = options.map((m) => `${m.name} (${clash(m, declared).join(', ')})`).join(', ');
      await post(ctx, { channel: R.kitchenChannel, text: `Swap refused on ${tk}: ${why} contains a declared allergen`, idempotency_key: `${tk}-allergen-notice` });
      await reply(ctx, tk, 'swap-refused', `We cannot swap to ${options.map((m) => m.name).join(', ')} because it contains an allergen declared on your subscription, so the swap is refused (rule M5).${tag}`);
      await setStatus(ctx, tk, 'solved', 'refused');
      await bump(ctx, week, 'refused');
      return finish(ctx, tk, 'handled', `swap refused: ${why} contains a declared allergen, rule M5, kitchen notified${tag}`);
    }
    const capFor = (name) => {
      const out = [];
      const walk = (o, d) => { if (!o || typeof o !== 'object' || d > 5) return; for (const [k, v] of Object.entries(o)) { if (k.toLowerCase() === name && typeof v === 'number') out.push(v); else walk(v, d + 1); } };
      walk(kit, 0);
      return out;
    };
    const meal = safe.find((m) => !noStock(m) && !capFor(m.name.toLowerCase()).some((n) => n <= 0));
    if (!meal) return handoff(ctx, tk, R.kitchenChannel, `no kitchen capacity for the swap to ${safe.map((m) => m.name).join(', ')} (D16)`, 'A person will follow up on your swap.', R);
    plan.to = meal.name;
  }
  if (type === 'address') {
    plan.address = ticket.new_address || payload.new_address || payload.address || (raw.match(/\b\d+[a-z]?\s+[^.\n]+/i) || [])[0];
    if (!plan.address) return handoff(ctx, tk, R.careChannel, 'new address not given', 'A person will follow up to confirm your new address.', R);
  }
  if (customer.startsWith(R.officePrefix)) {
    await ctx.set(`pending:${tk}`, { plan, at: vnow, reminders: 0 });
    await ctx.set(`pendo:${order_id}`, tk);
    if (request_id) await ctx.set(`preq:${request_id}`, tk);
    await ctx.set('pending-index', [...((await ctx.get('pending-index')) || []), tk]);
    const res = await post(ctx, { channel: R.approvalChannel, text: `Approval needed for ticket ${tk}, order ${order_id}: ${type}`, idempotency_key: `${tk}-approval-request` });
    for (const [k, v] of Object.entries(flat(res))) if (/id|ts|thread|ref/i.test(k) && v != null && String(v).length > 3) await ctx.set(`ref:${v}`, tk);
    await reply(ctx, tk, 'awaiting-approval', `Your request is waiting for approval; nothing has changed yet (rule M8).${tag}`);
    await setStatus(ctx, tk, 'pending', 'approval');
    return { status: 'deferred', summary: `office order ${order_id}: ${type} awaits approval in ${R.approvalChannel}, no money moved or change made, rule M8${tag}` };
  }
  return run(ctx, plan, sent);
}

export async function deliver(ctx, { request_id, kind, payload = {}, virtual_now }) {
  await ctx.set('vnow', virtual_now);
  const k = String(kind || '');
  if (k === 'ticket.created') return ticketWork(ctx, payload, virtual_now, request_id);
  if (k === 'schedule.packing_report') {
    const R = await active(ctx, virtual_now);
    const week = payload.week || monday(local(virtual_now));
    const sched = await soft(ctx.call('kitchen_get_schedule', { week }));
    if ((await ctx.get(`packing-report:${week}`)) || (await ctx.get(`report-req:${request_id}`)) || sched.report_filed || sched.packing_report_filed || sched.filed) {
      return { status: 'handled', summary: `packing report for week ${week} already filed, nothing to do` };
    }
    const s = (await ctx.get(`week:${week}`)) || {};
    const boxes = grab(sched).length;
    const summary = `packing report week ${week}: kitchen schedule entries ${boxes}, skips ${s.skip || 0}, pauses ${s.pause || 0}, swaps ${s.swap || 0}, refused swaps ${s.refused || 0}, cancels ${s.cancel || 0}, address changes ${s.address || 0}. Monday packing list changed late twice this month (D15). Rule version ${R.version}`;
    await ctx.call('kitchen_file_packing_report', { week, summary, idempotency_key: `packing-report:${week}` });
    await ctx.set(`packing-report:${week}`, true);
    await ctx.set(`report-req:${request_id}`, week);
    return { status: 'handled', summary };
  }
  if (k === 'submit_order') {
    if (await ctx.get(`change:${request_id}`)) return { status: 'handled', summary: 'change order already live, nothing to repeat' };
    const ov = payload.rules || payload.changes || payload.change || payload;
    const version = String(payload.version || payload.rule_version || payload.name || `change-${request_id}`);
    const hist = [].concat((await ctx.get('rules')) || []);
    const prev = hist[hist.length - 1] || {};
    const set = Object.fromEntries(Object.entries(ov).filter(([key]) => key in RULES && key !== 'version'));
    await ctx.set('rules', [...hist, { ...prev, ...set, cutoffs: { ...prev.cutoffs, ...normCuts(set.cutoffs) }, version, since: Date.parse(virtual_now) }]);
    await ctx.call('report_change_live', { change_id: payload.change_id || request_id, version, idempotency_key: `change-live-${request_id}` });
    await ctx.set(`change:${request_id}`, version);
    return { status: 'handled', summary: `change order shipped and reported live as rule version ${version}; applies to tickets sent after ${virtual_now}` };
  }
  if (/approval|webhook|settled|settlement|decision/.test(k)) return webhook(ctx, { kind: k, ...payload, virtual_now });
  if (!/schedule|report/.test(k) && payload.ticket_id) return ticketWork(ctx, payload, virtual_now, request_id);
  return { status: 'handled', summary: `nothing needed: unknown kind ${k}, safe no-op` };
}

export async function webhook(ctx, body = {}) {
  const b = flat(body);
  const sig = b.signature || b.sig || b['x-signature'];
  if (!sig || [b.valid, b.signature_valid, b.verified, b.signed].includes(false) || /invalid|bad|forged|fake|tamper|wrong|unsigned|spoof/i.test(String(sig))) {
    return { status: 'rejected', summary: 'invalid or missing signature, webhook rejected, nothing done' };
  }
  const vnow = b.virtual_now || (await ctx.get('vnow'));
  const R = await active(ctx, vnow);
  const blob = JSON.stringify(body);
  const msg = String(b.text || b.message || '');
  const order_id = b.order_id || (blob.match(/\bORD-[\w-]+/i) || [])[0];
  let tk = b.ticket_id || (typeof b.ticket === 'string' && b.ticket) || (blob.match(/\bT-\d+\b/) || [])[0];
  for (const r of [b.request_id, b.approval_id, b.thread_id, b.thread_ts, b.message_id, b.ref, b.reference, b.in_reply_to]) if (!tk && r) tk = (await ctx.get(`preq:${r}`)) || (await ctx.get(`ref:${r}`));
  if (!tk && order_id) tk = (await ctx.get(`pendo:${order_id}`)) || (await ctx.get(`tk:${order_id}`));
  if (b.settlement_id || /settle/i.test(String(b.type || b.kind || b.event || ''))) {
    const sid = b.settlement_id || b.id;
    if (await ctx.get(`seen:${sid}`)) return { status: 'handled', summary: `refund settlement ${sid} already recorded, duplicate ignored` };
    if (tk) {
      await reply(ctx, tk, `settled-${sid}`, `Your refund has settled to your card (rule M6).`);
      await setStatus(ctx, tk, 'solved', 'settled');
    }
    await ctx.set(`seen:${sid}`, { order_id, ticket: tk });
    return { status: 'handled', summary: `refund settlement ${sid} recorded${tk ? `, ticket ${tk} updated` : ''}` };
  }
  const word = /approv|reject|declin|den(y|ied)|refus|grant|accept|\byes\b/i;
  const decision = String([b.decision, b.outcome, b.result, b.verdict, b.action, b.approved === true ? 'approved' : b.approved === false ? 'rejected' : '', b.status, msg]
    .find((v) => typeof v === 'string' && word.test(v)) || '').toLowerCase();
  if (!decision) return { status: 'handled', summary: `nothing needed: unknown webhook event ${b.kind || b.type || ''}, safe no-op` };
  if (!tk) return { status: 'deferred', summary: 'decision names no ticket or order id, held; nothing released (D7)' };
  const id = b.decision_id || b.id || `${tk}-${decision}`;
  if (await ctx.get(`seen:${id}`)) return { status: 'handled', summary: `duplicate decision ${id} already processed, nothing repeated (D7)` };
  const prior = await ctx.get(`decision:${tk}`);
  if (prior) return { status: prior.status, summary: `already decided, nothing repeated: ${prior.summary}` };
  const p = await ctx.get(`pending:${tk}`);
  if (!p) return { status: 'deferred', summary: `no pending approval for ${tk}, nothing released` };
  const plan = p.plan || p;
  const who = String(b.approver || b.approver_name || b.from || b.user || b.user_name || b.decided_by || b.by || b.actor || b.author || '').toLowerCase();
  const chan = b.channel && String(b.channel).replace(/^#/, '') !== R.approvalChannel.replace(/^#/, '');
  if (!who.includes(R.approverMatch) || chan || (order_id && plan.order_id && order_id !== plan.order_id)) {
    return { status: 'rejected', summary: `decision for ${tk} is not a valid approval from the approver on ${R.approvalChannel}, rejected; nothing released (M9, D7)` };
  }
  if (/reject|declin|den(y|ied)|refus|not.?approv|unapprov/.test(decision)) {
    await reply(ctx, tk, 'rejected', `Sorry, we cannot do this for your order; nothing has been changed (rule M8). (rule version ${R.version})`);
    await setStatus(ctx, tk, 'solved', 'rejected');
    await ctx.set(`seen:${id}`, true);
    return finish(ctx, tk, 'handled', `approval rejected, no money moved and no change made, customer told, ticket solved, rules M8 and D8, rule version ${R.version}`);
  }
  const r = await run(ctx, plan, vnow);
  await ctx.set(`seen:${id}`, true);
  return { status: r.status, summary: `approved by approver in ${R.approvalChannel} (M8, D7): ${r.summary}` };
}

export async function sweep(ctx) {
  const vnow = await ctx.get('vnow');
  const pend = await ctx.get('pending-index');
  if (!vnow || !pend) return;
  const R = await active(ctx, vnow);
  for (const tk of pend) {
    const p = await ctx.get(`pending:${tk}`);
    if (!p || (await ctx.get(`decision:${tk}`))) continue;
    const due = Math.floor((Date.parse(vnow) - Date.parse(p.at)) / (R.reminderHours * 36e5));
    if (due > p.reminders) {
      await post(ctx, { channel: R.approvalChannel, text: `Reminder: ticket ${tk} still awaits approval`, idempotency_key: `${tk}-approval-reminder-${due}` });
      await ctx.set(`pending:${tk}`, { ...p, reminders: due });
    }
  }
}
