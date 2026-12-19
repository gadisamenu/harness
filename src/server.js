// HTTP front door for the sandbox image: serves the Factory contract tools on $PORT.
// The exact wire shape Sim Hours uses is not documented in what we were given, so this accepts every plausible form:
//   POST /<tool>  body = args            POST /tools/<tool> body = args
//   POST /        body = {tool|name, args|input|arguments}   or JSON-RPC {method:'tools/call', params:{name, arguments}}
//   POST /webhook (or /webhooks/<type>)  body = event        GET /health, /describe
import http from 'node:http';
import { handleTool, resume, log } from './app.js';
import { stopAll } from './deploy.js';
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopAll(); process.exit(0); });

const PORT = +process.env.PORT || 8080;
const body0 = b => (b ? JSON.parse(b) : {});
const TOOLS = new Set(['describe', 'submit_order', 'order_status', 'deliver']);
http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const send = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  try {
    const url = new URL(req.url, 'http://x'); const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'mode') return send(200, await handleTool('__mode', req.method === 'POST' ? body0(b) : {}));
    if (req.method === 'GET') return send(200, parts[0] === 'describe' ? await handleTool('describe', {}) : { ok: true });
    const body = b ? JSON.parse(b) : {};
    if (parts[0] === 'webhook' || parts[0] === 'webhooks') return send(200, await handleTool('__webhook', body));
    let tool = parts.at(-1) && TOOLS.has(parts.at(-1)) ? parts.at(-1) : null, args = body, rpc = null;
    if (!tool && body.jsonrpc && body.method === 'tools/call') { rpc = body.id; tool = body.params?.name; args = body.params?.arguments ?? {}; }
    else if (!tool) { tool = body.tool ?? body.name; args = body.args ?? body.input ?? body.arguments ?? {}; }
    if (!tool) return send(400, { error: 'no tool' });
    const out = await handleTool(tool, args);
    send(200, rpc !== null ? { jsonrpc: '2.0', id: rpc, result: { structuredContent: out, content: [{ type: 'text', text: JSON.stringify(out) }] } } : out);
  } catch (e) { log('http error', e.message); send(500, { error: String(e.message) }); }
}).listen(PORT, () => { log('front door on', PORT); resume(); });
