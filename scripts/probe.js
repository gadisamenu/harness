import fs from 'node:fs';
import { McpClient } from '../src/mcp.js';
const o = JSON.parse(fs.readFileSync('data/private/haldenorder1.json', 'utf8'));
const w = new McpClient(o.world.mcp_url, o.world.factory_token);
const [tool, json] = process.argv.slice(2);
try { console.log(JSON.stringify(await w.call(tool, json ? JSON.parse(json) : {}), null, 1)); } catch (e) { console.log('ERR', e.message); }
