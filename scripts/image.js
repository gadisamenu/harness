// Build the harness image only when its inputs changed.
// The tag is a hash of every file the Dockerfile copies; if an image with that tag exists, nothing is built.
// Usage: node scripts/image.js [--print]   (--print: show the tag and whether a build is needed, build nothing)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const NAME = process.env.IMAGE_NAME || 'delivery-harness';
const INPUTS = ['Dockerfile', '.dockerignore', 'package.json', 'template', 'config', 'src', 'memory'];

function files(p) {
  const full = path.join(ROOT, p);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return [p];
  return fs.readdirSync(full).sort().flatMap(f => files(path.join(p, f)));
}
const h = crypto.createHash('sha256');
for (const f of INPUTS.flatMap(files)) { h.update(f + '\0'); h.update(fs.readFileSync(path.join(ROOT, f))); h.update('\0'); }
const tag = `${NAME}:${h.digest('hex').slice(0, 12)}`;

const info = spawnSync('docker', ['info'], { encoding: 'utf8' });
if (info.status !== 0) { console.error(tag, 'docker is not reachable:', (info.stderr || info.error?.message || '').trim().split('\n').at(-1)); process.exit(2); }
const exists = spawnSync('docker', ['image', 'inspect', tag], { stdio: 'ignore' }).status === 0;
if (process.argv.includes('--print')) { console.log(tag, exists ? 'up to date' : 'build needed'); process.exit(0); }
if (exists) { console.log(tag, 'up to date; no build'); }
else {
  console.log('building', tag);
  const r = spawnSync('docker', ['build', '-t', tag, ROOT], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
execFileSync('docker', ['tag', tag, `${NAME}:latest`]);
console.log(`${NAME}:latest ->`, tag);
