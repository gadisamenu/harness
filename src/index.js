import fs from 'node:fs';
import { McpClient } from './mcp.js';
import { handleTool, resume } from './app.js';
import { stopAll } from './deploy.js';
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopAll(); process.exit(0); });
const env = Object.fromEntries(fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const HOST = process.env.SIMHOURS_HOST || env.SIMHOURS_HOST;
if (!HOST || HOST.includes('PLACEHOLDER')) { console.error('Set SIMHOURS_HOST (base URL of Sim Hours) in .env'); process.exit(1); }
const log = (...a) => { const s = `${new Date().toISOString()} ${a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')}`; console.log(s.slice(0, 600)); fs.appendFileSync((process.env.HARNESS_OUT||'.')+'/relay.log', s + '\n'); };

async function process_(item) {
  const kind = item.kind;
  if (kind === 'health') return { output: await handleTool('describe', {}) };
  if (kind === 'call') {
    const tool = item.tool ?? item.name ?? item.tool_name;
    const input = item.args ?? item.input ?? item.arguments ?? {};
    return { output: await handleTool(tool, input, item) };
  }
  if (kind === 'webhook') { return { output: await handleTool('__webhook', item.body ?? item.payload ?? item, item) }; }
  if (kind === 'probe') return { output: { ok: true } };
  return { error: `unknown kind ${kind}` };
}
const seen = new Map();
const replier = new McpClient(HOST.replace(/\/$/, '') + '/api/mcp/relay', env.RELAY_KEY);
replier.init().catch(e => log('replier init', e.message));
setInterval(() => replier.tools().catch(() => {}), 15000); // keep the connection warm
async function loop(n) {
  let fails = 0;
  const relay = new McpClient(HOST.replace(/\/$/, '') + '/api/mcp/relay', env.RELAY_KEY, 60000);
  for (;;) {
    try {
      const item = await relay.call('endpoint_inbox_next', { wait_s: 20 }); fails = 0;
      const it = item?.item ?? item;
      if (!it || !it.message_id) continue;
      log('ITEM', n, it);
      const id = it.message_id;
      if (seen.has(id)) { relay.call('endpoint_inbox_ack', { message_id: id }).catch(() => {}); continue; }
      seen.set(id, 1);
      (async () => {
        let res; try { res = await process_(it); } catch (e) { log('handler error', e.stack || e.message); res = { error: String(e.message) }; }
        const t0 = Date.now();
        await replier.call('endpoint_reply', { message_id: id, ...res }).then(() => log('replied', id, Date.now() - t0, 'ms', res), e => log('reply err', e.message));
        replier.call('endpoint_inbox_ack', { message_id: id }).catch(() => {});
      })();
    } catch (e) { log('loop error', e.message.slice(0, 160)); fails++; await new Promise(r => setTimeout(r, Math.min(30000, 2000 * 2 ** Math.min(fails - 1, 4)) + Math.random() * 1000)); }
  }
}
log('relay connecting to', HOST);
[1, 2, 3].forEach(n => loop(n));
resume();
