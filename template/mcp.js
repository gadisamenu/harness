// Minimal MCP Streamable-HTTP client (JSON-RPC over fetch; handles JSON or SSE replies).
export class McpClient {
  constructor(url, token, timeoutMs = 30000) { this.url = url; this.token = token; this.timeoutMs = timeoutMs; this.sid = null; this.id = 1; this.ready = null; }
  // A server-side failure (5xx, 429, lost session, empty rpc error) drops the session so the next call starts a fresh one; such errors are marked transient.
  reset() { this.sid = null; this.ready = null; }
  _fail(msg, transient) { const e = new Error(msg); e.transient = transient; if (transient) this.reset(); throw e; }
  async _post(body, timeoutMs = this.timeoutMs) {
    const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    if (this.token) h.authorization = `Bearer ${this.token}`;
    if (this.sid) h['mcp-session-id'] = this.sid;
    let r, text;
    try {
      r = await fetch(this.url, { method: 'POST', headers: h, body: JSON.stringify(body), signal: AbortSignal.timeout(Math.max(1000, timeoutMs)) });
      text = await r.text();
    } catch (e) { this._fail(e.message, true); }
    const sid = r.headers.get('mcp-session-id'); if (sid) this.sid = sid;
    if (!r.ok) this._fail(`HTTP ${r.status} ${text.slice(0, 300)}`, r.status >= 500 || r.status === 429 || r.status === 404);
    if (!text.trim()) return null;
    let msg;
    if ((r.headers.get('content-type') || '').includes('text/event-stream')) {
      const datas = text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).filter(Boolean);
      msg = datas.map(d => JSON.parse(d)).find(m => m.id === body.id) ?? JSON.parse(datas.at(-1));
    } else msg = JSON.parse(text);
    if (msg.error) this._fail(`rpc ${msg.error.code}: ${msg.error.message}`, msg.error.code === 0 || msg.error.code === -32603 || !msg.error.message);
    return msg.result;
  }
  async init() {
    if (!this.ready) this.ready = (async () => {
      await this._post({ jsonrpc: '2.0', id: this.id++, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'delivery-harness', version: '0.1.0' } } });
      await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => {});
    })().catch(e => { this.ready = null; throw e; });
    return this.ready;
  }
  async tools() { await this.init(); return (await this._post({ jsonrpc: '2.0', id: this.id++, method: 'tools/list' })).tools; }
  async call(name, args = {}, timeoutMs) {
    await this.init();
    const res = await this._post({ jsonrpc: '2.0', id: this.id++, method: 'tools/call', params: { name, arguments: args } }, timeoutMs);
    let v = res?.structuredContent;
    if (v === undefined) { const t = (res?.content || []).map(c => c.text).join(''); try { v = JSON.parse(t); } catch { v = t; } }
    const fail = x => { const e = new Error(typeof x === 'string' ? x : JSON.stringify(x)); e.payload = x; throw e; };
    if (res?.isError) fail(v);
    if (v && typeof v === 'object' && 'ok' in v && 'data' in v && 'error' in v) { if (!v.ok) fail(v.error ?? v); v = v.data; }
    if (v && typeof v === 'object' && 'status' in v && 'response' in v && 'tool' in v) {
      if (v.status !== 'ok') { const e = new Error(JSON.stringify(v.response)); e.payload = v.response; e.code = v.response?.error; throw e; }
      return v.response;
    }
    return v;
  }
}
