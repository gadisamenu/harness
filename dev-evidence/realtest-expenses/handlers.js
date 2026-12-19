const RULES = {
  autoPayLimit: 10000,
  lateDays: 60,
  freqDays: 30,
  freqMax: 3,
  channel: 'finance-approvals',
  financeLead: /fin|lead|cfo/i,
  alcohol: /\b(wine|beer|spirits?|cocktails?|liquor|whisk(e)?y|vodka|champagne|alcohol)\b/i,
  ambiguous: /\b(bar|tab|drinks?|booze|combined)\b/i,
  currencyCode: /\b(EUR|GBP|JPY|CAD|AUD|CHF|CNY|INR|MXN)\b|€|£/,
  currency: 'USD'
};

const DATE = /^\d{4}-\d\d-\d\d/;
const key = (id) => `claim:${id}`;
const day = (x) => Date.parse(typeof x === 'string' && DATE.test(x) ? x.slice(0, 10) : new Date(x).toISOString().slice(0, 10)) / 864e5;
const sum = (ls) => ls.reduce((s, l) => s + l.cents, 0);
const money = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')} USD`;
const out = (summary) => ({ status: 'handled', summary });
const paidCents = (c) => (Array.isArray(c.payments) && c.payments.length ? sum(c.payments) : c.paid_cents);

async function step(ctx, rec, name, fn) {
  if (rec.steps[name]) return;
  await fn();
  rec.steps[name] = 1;
  await ctx.set(key(rec.id), rec);
}
const reply = (ctx, rec, name, text) => step(ctx, rec, 'reply:' + name, () => ctx.call('claims_reply', { claim_id: rec.id, text }));
const status = (ctx, rec, s) => step(ctx, rec, 'status:' + s, () => ctx.call('claims_set_status', { claim_id: rec.id, status: s }));

async function payAll(ctx, rec) {
  for (const l of rec.pay) {
    await step(ctx, rec, 'pay:' + l.id, () => ctx.call('claims_pay', { claim_id: rec.id, line_id: l.id, cents: l.cents, idempotency_key: `${rec.id}:${l.id}:pay` }));
  }
}

async function conclude(ctx, rec, decision, rule, text, final) {
  rec.decision = decision;
  await ctx.set(key(rec.id), rec);
  await reply(ctx, rec, rule + ':' + decision, `${text} (rule ${rule})`);
  await status(ctx, rec, final);
  return out(`${rec.id}: ${decision} under ${rule}: ${text}`);
}

const handoff = (ctx, rec, rule, why) =>
  conclude(ctx, rec, 'handoff', rule, `A person will review your claim: ${why}. Nothing has been paid or declined.`, 'with_person');

function recentCount(claim, filed) {
  return (claim.recent_claims || []).filter((e) => {
    const obj = e && typeof e === 'object';
    if ((obj ? e.id : e) === claim.id) return false;
    const d = obj ? e.date : DATE.test(String(e)) ? e : null;
    return d == null || filed - day(d) <= RULES.freqDays;
  }).length;
}

async function created(ctx, id, now) {
  const r = await ctx.call('claims_get', { claim_id: id });
  const claim = r.claim ?? r;
  const lines = Array.isArray(claim.lines) ? claim.lines : [];
  const total = lines.reduce((s, l) => s + (Number.isInteger(l.cents) ? l.cents : NaN), 0);
  let rec = await ctx.get(key(id));
  const prior = paidCents(claim);
  if (!rec && prior) rec = { id, steps: {}, decision: 'paid', total: prior, employee: claim.employee };
  if (rec && rec.decision !== 'waiting_receipt') {
    if (rec.decision === 'paid' && rec.total !== total) {
      await reply(ctx, rec, 'review', 'This claim was already paid and the re-sent version differs, so nothing more is paid and a person will review it (rule E1).');
      await status(ctx, rec, 'with_person');
      return out(`${id}: re-sent after payment with a different amount; nothing more paid, with_person (rule E1)`);
    }
    return {
      status: ['awaiting_approval', 'approving'].includes(rec.decision) ? 'deferred' : 'handled',
      summary: `${id}: already ${rec.decision}; nothing repeated`
    };
  }
  rec ??= { id, steps: {}, filed: day(now ?? ctx.now()) };
  rec.employee = claim.employee;
  rec.total = total;
  const malformed = !lines.length || !DATE.test(String(claim.date)) || lines.some((l) => !(Number.isInteger(l.cents) && l.cents > 0));
  if (malformed) return handoff(ctx, rec, 'E1', 'the claim is malformed (no lines, bad date or non-positive amounts)');
  if (recentCount(claim, rec.filed) > RULES.freqMax) {
    return handoff(ctx, rec, 'E6', `you have more than ${RULES.freqMax} claims in the last ${RULES.freqDays} days`);
  }
  if (rec.filed - day(claim.date) > RULES.lateDays) {
    return conclude(ctx, rec, 'declined', 'E5', `Claim declined: it was filed more than ${RULES.lateDays} days after the expense date.`, 'solved');
  }
  const foreign = (claim.currency && claim.currency !== RULES.currency) ||
    lines.some((l) => (l.currency && l.currency !== RULES.currency) || RULES.currencyCode.test(String(l.desc ?? '')));
  if (foreign) return handoff(ctx, rec, 'E1', 'the claim is not in USD and no exchange rate is available');
  if (!claim.receipt) {
    return conclude(ctx, rec, 'waiting_receipt', 'E3', 'Please send the receipt; a claim without a receipt is never paid. Status is waiting.', 'waiting');
  }
  const rest = lines.filter((l) => !RULES.alcohol.test(String(l.desc ?? '')));
  if (rest.some((l) => RULES.ambiguous.test(String(l.desc ?? '')))) {
    return handoff(ctx, rec, 'E4', 'a line cannot be clearly identified as alcohol or not');
  }
  rec.pay = rest.map((l) => ({ id: l.id, cents: l.cents }));
  const payable = sum(rec.pay);
  const note = rest.length < lines.length ? ' Alcohol lines are not reimbursable (E4).' : '';
  if (!payable) {
    return conclude(ctx, rec, 'declined', 'E4', 'Claim declined: alcohol is not reimbursable and no other lines remain.', 'solved');
  }
  if (total > RULES.autoPayLimit) {
    if (!rec.steps.approval) {
      const a = await ctx.call('approval_request', { channel: RULES.channel, subject: id, cents: payable, idempotency_key: `${id}:approval` });
      rec.approvalId = a?.approval_id ?? a?.id;
      rec.steps.approval = 1;
      if (rec.approvalId) await ctx.set('appr:' + rec.approvalId, id);
    }
    const s = await conclude(ctx, rec, 'awaiting_approval', 'E2',
      `Your claim is above ${money(RULES.autoPayLimit)} and needs finance lead approval before any payment; ${money(payable)} was sent for approval.${note}`, 'waiting');
    return { ...s, status: 'deferred' };
  }
  rec.decision = 'paying';
  await ctx.set(key(id), rec);
  await payAll(ctx, rec);
  return conclude(ctx, rec, 'paid', 'E1', `Claim paid ${money(payable)} in full.${note}`, 'solved');
}

async function decideApproval(ctx, d) {
  let rec = await ctx.get(key(d.subject));
  if (!rec) {
    const mapped = await ctx.get('appr:' + d.approval_id);
    rec = mapped && (await ctx.get(key(mapped)));
  }
  if (!rec || !['awaiting_approval', 'approving'].includes(rec.decision)) {
    return { ok: false, summary: `approval ${d.approval_id} for unknown or non-awaiting subject ${d.subject}: recorded, nothing paid (rule E2)` };
  }
  const by = String(d.by ?? '');
  if (rec.employee && by.toLowerCase() === String(rec.employee).toLowerCase()) {
    const s = await handoff(ctx, rec, 'E2', 'an approval by the claimant cannot be accepted');
    return { ok: true, summary: s.summary };
  }
  if (!RULES.financeLead.test(by)) return { ok: false, summary: `approval for ${rec.id} by ${by} is not from the finance lead: nothing paid (rule E2)` };
  const dec = String(d.decision ?? '').toLowerCase();
  if (/^approv/.test(dec)) {
    rec.decision = 'approving';
    await ctx.set(key(rec.id), rec);
    await payAll(ctx, rec);
    const s = await conclude(ctx, rec, 'paid', 'E2', `The finance lead approved your claim; ${money(sum(rec.pay))} has been paid.`, 'solved');
    return { ok: true, summary: s.summary };
  }
  if (/^(reject|den|declin)/.test(dec)) {
    const s = await conclude(ctx, rec, 'rejected', 'E2', 'Your claim was not approved by the finance lead, so nothing is paid.', 'solved');
    return { ok: true, summary: s.summary };
  }
  return { ok: false, summary: `approval ${d.approval_id} has unknown decision: nothing paid (rule E2)` };
}

export async function webhook(ctx, body) {
  const unsigned = (body && typeof body === 'object' && 'signature' in body && !body.signature) ||
    [body?.signed, body?.verified, body?.signature_valid, body?.valid].includes(false);
  if (unsigned) return { ok: false, summary: 'unsigned or invalid webhook: ignored, nothing paid (rule E2)' };
  const d = body?.data ?? body ?? {};
  const k = 'approval:' + (d.approval_id ?? d.subject);
  if (await ctx.get(k)) return { ok: true, summary: `approval ${d.approval_id} already processed: nothing repeated (rule E2)` };
  const res = await decideApproval(ctx, d);
  await ctx.set(k, res);
  return res;
}

export async function deliver(ctx, { kind, payload, virtual_now }) {
  if (kind === 'claim.created') {
    const id = payload?.claim_id;
    if (!id) return { status: 'rejected', summary: 'claim.created without claim_id' };
    return created(ctx, id, virtual_now);
  }
  if (kind === 'approval.decided') {
    const r = await webhook(ctx, payload);
    return { status: r.ok ? 'handled' : 'rejected', summary: r.summary };
  }
  return out(`unknown delivery kind ${kind}: safe no-op`);
}
