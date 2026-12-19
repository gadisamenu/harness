// Model access. Providers, in order of preference:
//  1. anthropic-http : SIMHOURS_MODEL_ANTHROPIC_BASE_URL + SIMHOURS_MODEL_API_KEY (the sandbox), or ANTHROPIC_API_KEY
//  2. claude-cli     : local development only (CLAUDE_CODE_EXECPATH / `claude` on PATH)
// Every call is appended to ledger/ledger.jsonl (stage, product, model, tokens, usd, ms).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, OUT } from './paths.js';
import { agents } from './modes.js';

const prices = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'config/prices.json'), 'utf8'));

const BASE = process.env.SIMHOURS_MODEL_ANTHROPIC_BASE_URL || (process.env.ANTHROPIC_API_KEY ? 'https://api.anthropic.com' : '');
const KEY = process.env.SIMHOURS_MODEL_API_KEY || process.env.ANTHROPIC_API_KEY || '';
const BUDGET = process.env.SIMHOURS_BUDGET_USD ? +process.env.SIMHOURS_BUDGET_USD : null;
const OAI = process.env.SIMHOURS_MODEL_OPENAI_BASE_URL || '';
const OR_KEY = process.env.OPENROUTER_API_KEY || '', OR_BASE = process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';
let skipOR = false;
export const autoProvider = () => (BASE && KEY ? 'anthropic-http' : (OR_KEY && !skipOR ? 'openrouter' : (findCli() ? 'claude-cli' : 'none')));
function switchFromOR(why) { if (!skipOR) { skipOR = true; ledger({ kind: 'provider_switch', from: 'openrouter', to: findCli() ? 'claude-cli' : 'none', reason: why }); console.log('provider switch: openrouter ->', findCli() ? 'claude-cli' : 'none', '(' + why + ')'); } }
async function orRemaining() { try { const j = await (await fetch(OR_BASE + '/key', { headers: { authorization: 'Bearer ' + OR_KEY }, signal: AbortSignal.timeout(8000) })).json(); return j.data?.limit_remaining ?? null; } catch { return null; } }
let spent = 0;
export const spentUsd = () => spent;

function findCli() {
  if (process.env.CLAUDE_CLI) return process.env.CLAUDE_CLI;
  if (process.env.CLAUDE_CODE_EXECPATH && fs.existsSync(process.env.CLAUDE_CODE_EXECPATH)) return process.env.CLAUDE_CODE_EXECPATH;
  return null;
}

export function ledger(entry) {
  fs.mkdirSync(path.join(OUT, 'ledger'), { recursive: true });
  fs.appendFileSync(path.join(OUT, 'ledger/ledger.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
}

/** ask(): retries transient failures (429/5xx/timeouts/network) with backoff, then tries the agent's `fallback` agent if one is registered. */
export async function ask(args) {
  const tried = [];
  let agent = args.agent ?? 'sonnet';
  for (;;) {
    tried.push(agent);
    for (let i = 0; ; i++) {
      try { return await askOnce({ ...args, agent }); }
      catch (e) { const transient = /429|5\d\d|timeout|aborted|fetch failed|ECONN|socket|overloaded|rate/i.test(e.message) && !/budget|weekly limit/i.test(e.message); if (!transient || i >= 2) { ledger({ kind: 'model_failure', stage: args.stage, agent, product: args.product, error: String(e.message).slice(0, 200) }); const fb = agents()[agent]?.fallback; if (fb && !tried.includes(fb)) { agent = fb; break; } throw e; } await new Promise(r => setTimeout(r, +(process.env.RETRY_BASE_MS || 2000) * (i + 1) ** 2)); }
    }
  }
}
/** Like ask() but returns parsed JSON, asking again once with a correction if the reply is not valid JSON. */
export async function askJson(args) {
  const t = await ask(args); try { return parseJson(t); } catch {}
  const t2 = await ask({ ...args, prompt: args.prompt + '\n\nYour previous reply was not valid JSON. Reply again with ONLY the JSON value, no commentary, no code fences.' });
  return parseJson(t2);
}
async function askOnce({ stage, agent = 'sonnet', product = null, run = null, issue = null, system = '', prompt, maxTokens = 8000 }) {
  const reg = agents()[agent]; if (!reg) throw new Error('unknown agent ' + agent);
  const model = reg.model;
  if (BUDGET != null && spent >= BUDGET) throw new Error(`model budget exhausted (${spent.toFixed(2)} of ${BUDGET} USD)`);
  if (BUDGET != null) { const p = prices()[model]; const est = p ? ((system.length + prompt.length) / 4 * p[0] + maxTokens * 0.5 * p[1]) / 1e6 : 0; if (spent + est > BUDGET) throw new Error(`model budget would be exceeded (spent ${spent.toFixed(2)} + estimate ${est.toFixed(2)} > ${BUDGET} USD)`); }
  const t0 = Date.now(); const prov = reg.provider === 'auto' ? autoProvider() : reg.provider; const priceKey = prov === 'openrouter' ? (reg.openrouter ?? model) : model; let text, inTok = 0, outTok = 0, usd = null;
  if (prov === 'anthropic-http') {
    const r = await fetch(BASE.replace(/\/$/, '') + '/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(240000),
      headers: { 'content-type': 'application/json', 'x-api-key': KEY, authorization: 'Bearer ' + KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, system: [{ type: 'text', text: system || 'You are a precise engineer.', cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: [{ type: 'text', text: prompt, cache_control: { type: 'ephemeral' } }] }] }),
    });
    const j = await r.json(); if (!r.ok) throw new Error('model http ' + r.status + ' ' + JSON.stringify(j).slice(0, 300));
    text = (j.content || []).map(c => c.text || '').join(''); inTok = j.usage?.input_tokens ?? 0; outTok = j.usage?.output_tokens ?? 0;
    const p = prices()[model]; usd = p ? (inTok * p[0] + outTok * p[1]) / 1e6 : null;
  } else if (prov === 'openrouter') {
    const left = await orRemaining(); if (left != null && left < 0.15 && findCli()) { switchFromOR(`only ${left} USD left on the OpenRouter key`); return askOnce(arguments[0]); } if (left != null && left < 0.02) throw new Error(`OpenRouter weekly limit reached (remaining ${left} USD)`);
    const r = await fetch(OR_BASE.replace(/\/$/, '') + '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(300000), headers: { 'content-type': 'application/json', authorization: 'Bearer ' + OR_KEY }, body: JSON.stringify({ model: reg.openrouter ?? model, messages: [{ role: 'system', content: system || 'You are a precise engineer.' }, { role: 'user', content: prompt }], max_tokens: maxTokens, usage: { include: true } }) });
    const j = await r.json(); if (!r.ok && (r.status === 402 || r.status === 403 || /limit|credit|quota/i.test(JSON.stringify(j))) && findCli()) { switchFromOR('openrouter http ' + r.status); return askOnce(arguments[0]); }
    if (!r.ok) throw new Error('openrouter http ' + r.status + ' ' + JSON.stringify(j).slice(0, 300).replace(/sk-or-[\w-]+/g, '<key>'));
    text = j.choices?.[0]?.message?.content ?? ''; inTok = j.usage?.prompt_tokens ?? 0; outTok = j.usage?.completion_tokens ?? 0; usd = j.usage?.cost ?? null;
  } else if (prov === 'openai-http') {
    if (!OAI || !KEY) throw new Error('openai-http needs SIMHOURS_MODEL_OPENAI_BASE_URL and SIMHOURS_MODEL_API_KEY');
    const r = await fetch(OAI.replace(/\/$/, '') + '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(240000), headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY }, body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], max_completion_tokens: maxTokens }) });
    const j = await r.json(); if (!r.ok) throw new Error('model http ' + r.status + ' ' + JSON.stringify(j).slice(0, 300));
    text = j.choices?.[0]?.message?.content ?? ''; inTok = j.usage?.prompt_tokens ?? 0; outTok = j.usage?.completion_tokens ?? 0;
    const p = prices()[model]; usd = p ? (inTok * p[0] + outTok * p[1]) / 1e6 : null;
  } else if (prov === 'mock') {
    text = await (await import('./mock.js')).mockReply({ stage, system, prompt, model }); inTok = Math.ceil(prompt.length / 4); outTok = Math.ceil(text.length / 4); usd = 0;
  } else if (prov === 'claude-cli') {
    const out = await new Promise((res, rej) => {
      const c = spawn(findCli(), ['-p', prompt, '--output-format', 'json', '--model', model, '--tools', '', '--system-prompt', system || 'You are a precise engineer. Follow the output format exactly.'], { stdio: ['ignore', 'pipe', 'pipe'], cwd: '/tmp' });
      let o = '', e = ''; c.stdout.on('data', d => o += d); c.stderr.on('data', d => e += d);
      const to = setTimeout(() => { c.kill(); rej(new Error('claude-cli timeout')); }, 600000);
      c.on('close', code => { clearTimeout(to); code === 0 ? res(o) : rej(new Error('claude-cli exit ' + code + ' ' + e.slice(0, 300))); });
    });
    const j = JSON.parse(out); text = j.result ?? ''; inTok = (j.usage?.input_tokens ?? 0) + (j.usage?.cache_creation_input_tokens ?? 0) + (j.usage?.cache_read_input_tokens ?? 0); outTok = j.usage?.output_tokens ?? 0; usd = j.total_cost_usd ?? null;
  } else throw new Error('no model provider available (set SIMHOURS_MODEL_* or ANTHROPIC_API_KEY, or run where the claude CLI exists)');
  const ms = Date.now() - t0; spent += usd ?? 0;
  ledger({ kind: 'model_call', stage, agent, product, run, issue, model, provider: prov, input_tokens: inTok, output_tokens: outTok, usd, ms });
  return text;
}

/** Extract a JSON value from model text (fenced or bare). */
export function parseJson(text) {
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/); const s = m ? m[1] : text;
  const a = s.search(/[\[{]/); const b = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  return JSON.parse(s.slice(a, b + 1));
}
/** Extract named file blocks: ```file:path\n...``` */
export function parseFiles(text) {
  const out = {}; const re = /```file:([^\n]+)\n([\s\S]*?)```/g; let m;
  while ((m = re.exec(text))) out[m[1].trim()] = m[2];
  if (!out['handlers.js']) { // tolerate a plain fenced js block, or an unterminated file block (truncated reply)
    const plain = text.match(/```(?:js|javascript)\s*\n([\s\S]*?)```/) ?? text.match(/```file:handlers\.js\n([\s\S]*)$/);
    if (plain && /export\s+(async\s+)?function\s+deliver/.test(plain[1])) out['handlers.js'] = plain[1];
  }
  return out;
}
