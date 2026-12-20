// Offline end-to-end test: fake Sim Hours world (MCP over http) + mock agent. No network, no model quota.
// usage: node scripts/selftest.js [mode]   (mode defaults to "test"; panel logic is exercised by "test-panel")
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'selftest-'));
process.env.SIMHOURS_WORKDIR = path.join(tmp, 'work'); process.env.HARNESS_OUT = path.join(tmp, 'out'); process.env.HARNESS_MEMORY = process.env.SELFTEST_MEMORY || path.join(tmp, 'memory'); process.env.HARNESS_MODE = process.argv[2] ?? 'test';
process.env.SIMHOURS_GIT_REMOTE ??= path.join(tmp, 'remote'); // a local remote: the harness must create and push the product and checks repos itself
const { handleTool, state } = await import('../src/app.js');
const calls = [];
const world = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c; const m = JSON.parse(b); const send = r => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: r })); };
  if (m.method === 'notifications/initialized') { res.writeHead(202); return res.end(); }
  if (m.method === 'initialize') return send({ protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'fake' } });
  if (m.method === 'tools/list') return send({ tools: [{ name: 'view' }, { name: 'ask_person' }, { name: 'pay', inputSchema: { required: ['amount'] } }, { name: 'list_things', inputSchema: {} }, { name: 'mark_build_complete' }, { name: 'report_change_live' }] });
  const { name, arguments: a } = m.params; calls.push([name, a]);
  const out = name === 'view' ? { personas: [{ id: 'pat', role: 'owner' }, { id: 'lee', role: 'ops' }], brief: process.env.SELFTEST_BRIEF ?? 'schedule appointments and cancel bookings' } : name === 'ask_person' ? { persona_id: a.persona_id, reply: 'mock answer to ' + a.question } : name === 'list_things' ? { items: [] } : { ok: true, order: a?.order_id };
  send({ structuredContent: out, content: [{ type: 'text', text: JSON.stringify(out) }] });
}).listen(0);
await new Promise(r => world.on('listening', r)); const url = `http://127.0.0.1:${world.address().port}/mcp`;
const wd = { mcp_url: url, factory_token: 'f', app_token: 'a', webhook_secret: 's' };
const ok = (c, msg) => { console.log(c ? 'PASS' : 'FAIL', msg); if (!c) process.exitCode = 1; };
const until = async (f, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await new Promise(r => setTimeout(r, 200)); } return false; };

await handleTool('submit_order', { kind: 'new_product', order_id: 'o1', run_id: 'selftest-run', client_name: 'Test Co', request_text: 'schedule appointments', world: wd });
ok(await until(() => ['live', 'failed'].includes(state.orders.o1.state)) && state.orders.o1.state === 'live', 'new product goes live: ' + JSON.stringify(state.orders.o1));
const d = (id, amount) => handleTool('deliver', { request_id: id, kind: 'request.created', product_id: 'test-co', payload: { amount, request: id }, virtual_now: '2026-12-19T10:00:00Z' });
let r = await d('r1', 80); ok(r.status === 'handled' && r.served_by_version === '1.0.0', 'under-limit handled by 1.0.0: ' + JSON.stringify(r));
r = await d('r2', 80 + 20 + 1); ok(r.status === 'deferred', 'over-limit deferred');
const again = await d('r1', 80); ok(JSON.stringify(again) === JSON.stringify(r) || again.request_id === 'r1', 'repeat request_id answered');
const before = calls.filter(c => c[0] === 'pay').length;
r = await d('r3', 70); ok(r.status === 'handled', 'amount 70 handled under v1.0.0 (limit 100)');
await handleTool('submit_order', { kind: 'change', order_id: 'o2', run_id: 'selftest-run', product_id: 'test-co', request_text: 'limit drops to 50', world: wd });
ok(await until(() => ['live', 'failed'].includes(state.orders.o2.state)) && state.orders.o2.state === 'live', 'change goes live: ' + JSON.stringify(state.orders.o2));
r = await d('r4', 70); ok(r.status === 'deferred' && r.served_by_version === '1.1.0', 'amount 70 now deferred by 1.1.0: ' + JSON.stringify(r));
const rel = fs.readFileSync(path.join(process.env.HARNESS_OUT, 'RELEASES.md'), 'utf8'); ok(/1\.0\.0/.test(rel) && /1\.1\.0/.test(rel), 'RELEASES.md lists both versions');
const dl = fs.readFileSync(path.join(process.env.HARNESS_OUT, 'deliveries/selftest-run.jsonl'), 'utf8').trim().split('\n').map(JSON.parse); ok(dl.some(x => x.version === '1.0.0') && dl.some(x => x.version === '1.1.0'), 'deliveries attributed to both versions');
const payN = () => calls.filter(c => c[0] === 'pay' && c[1].idempotency_key === 'pay-r2').length;
const { default: dp } = { default: await import('../src/deploy.js') };
const hook = body => handleTool('__webhook', body);
ok(payN() === 0, 'over-limit request r2 was not paid before approval');
await hook({ webhook_id: 'w1', type: 'approval.decided', request: 'r2', decision: 'approved' });
ok(payN() === 1, 'approval webhook paid the pending request once');
await hook({ webhook_id: 'w1', type: 'approval.decided', request: 'r2', decision: 'approved' });
await hook({ webhook_id: 'w2', type: 'approval.decided', request: 'r2', decision: 'approved' });
ok(payN() === 1, 'duplicate approval webhooks did not pay twice (same id and new id)');
const nm = await handleTool('deliver', { request_id: 'sched1', kind: 'schedule.tick', product_id: 'test-co', payload: {}, virtual_now: '2026-12-19T12:00:00Z' }); ok(nm.status === 'handled', 'non-message delivery kind is handled: ' + nm.summary);
const dep = await import('../src/deploy.js'); dep.killForTest('test-co'); await new Promise(r => setTimeout(r, 300));
r = await d('r5', 20); ok(r.status === 'handled' && r.served_by_version === '1.1.0', 'product process killed: watchdog restarted it and the next delivery was served: ' + JSON.stringify(r));
r = await d('r2', 101); ok(r.request_id === 'r2' && r.status === 'deferred', 'after restart an old request id still returns its first answer (shared store)');
const gitlog = (await import('node:child_process')).execSync('git log --format=%s%n%b', { cwd: path.join(process.env.SIMHOURS_WORKDIR, 'products/test-co'), encoding: 'utf8' }); ok(/Issue: #2/.test(gitlog) && /Run: selftest-run/.test(gitlog), 'commits name issue and run');
{ const { execFileSync } = await import('node:child_process'); const R = process.env.SIMHOURS_GIT_REMOTE;
  const rels = fs.readFileSync(path.join(process.env.HARNESS_OUT, 'releases.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const has = (repo, sha) => { try { execFileSync('git', ['--git-dir', path.join(R, repo), 'cat-file', '-e', sha + '^{commit}'], { stdio: 'ignore' }); return true; } catch { return false; } };
  ok(rels.length >= 2 && rels.every(r => r.pushed === true), 'every release is recorded as pushed to SIMHOURS_GIT_REMOTE');
  ok(rels.every(r => has('test-co.git', r.commit)), 'every release commit is in the remote product repo: ' + rels.map(r => r.commit.slice(0, 7)).join(','));
  ok(fs.existsSync(path.join(R, 'test-co-checks.git')) && execFileSync('git', ['--git-dir', path.join(R, 'test-co-checks.git'), 'log', '--oneline', 'main'], { encoding: 'utf8' }).trim().length > 0, 'the checks repo is pushed separately (test-co-checks.git)');
  ok(execFileSync('git', ['--git-dir', path.join(R, 'test-co.git'), 'branch', '--list', 'runs/*'], { encoding: 'utf8' }).includes('runs/selftest-run'), 'a per-run branch keeps the run reachable in the remote'); }
ok(!fs.existsSync(path.join(process.env.SIMHOURS_WORKDIR, 'products/test-co/checks.json')), 'checks are not inside the product repo');
const led = fs.readFileSync(path.join(process.env.HARNESS_OUT, 'ledger/ledger.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const md = led.find(x => x.kind === 'mode'); ok(md && md.packs.includes('generic') && md.packs.includes('scheduling') && !md.packs.includes('finance-ops'), 'domain packs chosen from the brief: ' + md?.packs);
if (process.env.HARNESS_MODE === 'test-panel') { const pn = led.find(x => x.kind === 'panel'); ok(pn && pn.winner === 'mock' && pn.candidates.length === 2, 'panel picked the better builder: ' + JSON.stringify(pn?.candidates)); }
if (process.env.HARNESS_MODE === 'test-fallback') ok(led.some(x => x.kind === 'model_failure') && led.some(x => x.kind === 'model_call' && x.agent === 'mock'), 'failing agent fell back to the working agent');
if (process.env.HARNESS_MODE === 'test-auto') ok(md.mode === 'test-panel' && /auto: 2 rules/.test(md.why), 'auto picked a mode from rule count: ' + md.why);
if (process.env.SELFTEST_EXPECT_MEMORY) {
  const rc = led.find(x => x.kind === 'memory_recall'), rb = led.find(x => x.kind === 'memory_rebuild');
  ok(rc && rc.handlers && rc.transcript > 0, 'second run recalled the earlier run (code and transcript): ' + JSON.stringify(rc));
  ok(rb, 'second run rebuilt from the remembered code: ' + JSON.stringify(rb));
} else ok(fs.existsSync(path.join(process.env.HARNESS_MEMORY, 'test-co', 'handlers.js')) && fs.existsSync(path.join(process.env.HARNESS_MEMORY, 'test-co', 'transcript.json')), 'release saved the product to memory');
if (process.env.HARNESS_MODE === 'test-escalate') { const e = led.find(x => x.kind === 'escalation'); ok(e && e.to === 'mock', 'fix rounds escalated to the stronger agent: ' + JSON.stringify(e)); }
console.log('out:', tmp); process.exit(process.exitCode ?? 0);
