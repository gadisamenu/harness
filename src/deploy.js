// Deployment: each version runs as its own process from its own copy; all versions share one store file.
// Blue-green: start new -> health check -> atomically point routing at it -> drain and stop the old one.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WORK } from './paths.js';
import { productDir } from './build.js';

const procs = {};   // pid -> { version -> {child, port} }
export const routing = {}; // pid -> version currently receiving traffic
const inflight = {}; // `${pid}@${version}` -> count

export async function start(pid, version, world) {
  const src = productDir(pid), run = path.join(WORK, 'run', pid, version);
  fs.rmSync(run, { recursive: true, force: true }); fs.mkdirSync(run, { recursive: true });
  for (const f of fs.readdirSync(src)) if (['.js', '.json'].some(e => f.endsWith(e))) fs.copyFileSync(path.join(src, f), path.join(run, f));
  const child = spawn(process.execPath, ['server.js'], { cwd: run, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '0', PRODUCT_VERSION: version, STORE_FILE: path.join(WORK, 'run', pid, 'store.json'), WORLD: JSON.stringify(world) } });
  const logf = fs.createWriteStream(path.join(run, 'out.log'));
  child.stderr.pipe(logf);
  const port = await new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error('product did not start')), 15000);
    child.stdout.on('data', d => { logf.write(d); const m = String(d).match(/LISTENING (\d+)/); if (m) { clearTimeout(to); res(+m[1]); } });
    child.on('exit', c => { clearTimeout(to); rej(new Error('product exited ' + c)); });
  });
  const r = await fetch(`http://127.0.0.1:${port}/health`); if (!r.ok) throw new Error('health failed');
  (procs[pid] ??= {})[version] = { child, port, world };
  child.on('exit', () => { const cur = procs[pid]?.[version]; if (cur && cur.child === child && !cur.stopping) { delete procs[pid][version]; if (routing[pid] === version) { console.error(`watchdog: ${pid}@${version} exited; restarting`); restart(pid, version, world); } } });
  return port;
}

/** Atomic switch. Old version keeps serving requests already in flight, then stops. */
export function switchTo(pid, version) {
  const old = routing[pid]; routing[pid] = version;
  if (old && old !== version) setTimeout(() => stop(pid, old), 120000);
  return old;
}
let restarting = {};
async function restart(pid, version, world, n = 0) { const k = pid + '@' + version; if (restarting[k]) return restarting[k]; restarting[k] = (async () => { try { await start(pid, version, world); } catch (e) { if (n < 5) { await new Promise(r => setTimeout(r, 1000 * (n + 1))); restarting[k] = null; return restart(pid, version, world, n + 1); } console.error('watchdog gave up', k, e.message); } finally { restarting[k] = null; } })(); return restarting[k]; }
function stop(pid, version) { const p = procs[pid]?.[version]; if (!p) return; p.stopping = true; if ((inflight[`${pid}@${version}`] ?? 0) > 0) return setTimeout(() => stop(pid, version), 10000); p.child.kill(); delete procs[pid][version]; }

export async function send(pid, route, body, version = routing[pid], deadline = Date.now() + 100000) {
  let p = procs[pid]?.[version];
  if (!p && restarting[`${pid}@${version}`]) { await restarting[`${pid}@${version}`]; p = procs[pid]?.[version]; }
  if (!p) throw new Error(`no running ${pid}@${version}`);
  const k = `${pid}@${version}`; inflight[k] = (inflight[k] ?? 0) + 1;
  try { const r = await fetch(`http://127.0.0.1:${p.port}${route}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-deadline-ms': String(deadline) }, signal: AbortSignal.timeout(Math.max(3000, deadline - Date.now() - 2000)) }); return await r.json(); }
  finally { inflight[k]--; }
}
export const stopAll = () => { for (const vs of Object.values(procs)) for (const p of Object.values(vs)) { p.stopping = true; p.child.kill(); } };
export const running = pid => Object.keys(procs[pid] ?? {});
export const killForTest = (pid, version = routing[pid]) => procs[pid]?.[version]?.child.kill('SIGKILL');
