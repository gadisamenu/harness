// Deterministic stand-in "model" for plumbing tests (mode "test"). It is not used in any submitted run.
let failed = 0;
export async function mockReply({ stage, prompt, model }) {
  if (model === 'mock-flaky') throw new Error('http 503 overloaded');
  if (failed < +(process.env.MOCK_FAIL_FIRST || 0)) { failed++; throw new Error('http 429 rate limited'); }
  // A rebuild (new run of a known product) follows the spec in the prompt, like a real model: the limit is read from the
  // "Specification" section, not from the remembered code or the earlier mold that the prompt also carries.
  const spec = (prompt.match(/Specification[^\n]*:\n([\s\S]*?)\n\n(?:World tools|Your handlers)/) ?? [])[1] ?? '';
  const isChange = /REBUILD/.test(prompt) ? /up to 50\b|"limit":50/.test(spec) : /CHANGE ORDER|Change order|"limit":50/.test(prompt);
  const limit = isChange ? 50 : 100;
  if (stage === 'interviewer') { const n = (prompt.match(/^Q\d+:/gm) || []).length; return n >= 4 ? '{"done":true}' : JSON.stringify({ question: `Mock question ${n + 1} about limits and approvals?` }); }
  if (stage === 'mold') return JSON.stringify(mold(100));
  if (stage === 'change') return JSON.stringify({ ...mold(50), changes: [{ rule: 'M1', from: 'limit 100', to: 'limit 50', effective: 'new requests', reason: 'change order' }] });
  if (stage === 'examiner') {
    const c = (name, rule, amount, ex) => ({ name, rule, money: true, deliver: { kind: 'request.created', payload: { amount, request: 'r-' + name }, virtual_now: '2026-12-19T10:00:00Z' }, fixtures: {}, expect: ex });
    const pay = a => ({ status: 'handled', calls: [{ tool: 'pay', args: { amount: a } }] }); const ask = { status: 'deferred', no_calls: ['pay'], calls: [{ tool: 'request_approval' }] };
    if (isChange) return JSON.stringify([c('at new limit', 'M1', 50, pay(50)), c('over new limit', 'M1', 51, ask), c('old limit now needs approval', 'M1', 100, ask), c('under', 'M1', 10, pay(10))]);
    return JSON.stringify([c('at limit', 'M1', 100, pay(100)), c('over limit', 'M1', 101, ask), c('small', 'M1', 5, pay(5)), { name: 'unknown kind', rule: 'M2', deliver: { kind: 'weird.kind', payload: {} }, expect: { status: 'handled', no_calls: ['pay'] } }]);
  }
  return '```file:handlers.js\n' + code(model === 'mock-bad' ? limit * 2 : limit) + '```'; // mock-bad plants a wrong limit
}
const mold = limit => ({ product: 'mock-product', purpose: 'pay small requests, ask approval for large', delivery_kinds: [{ kind: 'request.created', handling: 'pay or ask approval' }], rules: [{ id: 'M1', text: `pay requests up to ${limit}; above needs approval`, source: [1], quote: 'mock', default: false, reason: 'mock' }, { id: 'M2', text: 'other kinds: no-op', source: [], quote: '', default: true, reason: 'mock default' }], defaults: [], numbers: { limit }, handoff: [], approvals: { channel: 'approvals', threshold: String(limit) }, side_effects: ['pay'], change_policy: 'new requests', open_questions: [] });
const code = limit => `const RULES = { limit: ${limit} };
export async function deliver(ctx, { request_id, kind, payload }) {
  if (kind !== 'request.created') return { status: 'handled', summary: 'no action for ' + kind };
  if (payload.amount > RULES.limit) { ctx.set('pending-' + payload.request, { amount: payload.amount }); await ctx.call('request_approval', { amount: payload.amount, key: 'ap-' + payload.request }); return { status: 'deferred', summary: 'M1 needs approval above ' + RULES.limit }; }
  await ctx.call('pay', { amount: payload.amount, idempotency_key: 'pay-' + payload.request });
  return { status: 'handled', summary: 'M1 paid ' + payload.amount };
}
export async function webhook(ctx, body) { const p = ctx.get('pending-' + body.request); if (p && body.decision === 'approved') { await ctx.call('pay', { amount: p.amount, idempotency_key: 'pay-' + body.request }); ctx.set('pending-' + body.request, null); } return { ok: true }; }
`;
