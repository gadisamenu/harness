// usage: node scripts/mode.js [name]   -> shows or switches the mode (takes effect on the next stage; no restart needed)
import { setMode, currentModeName, listModes } from '../src/modes.js';
if (process.argv[2]) setMode(process.argv[2]);
console.log('mode:', currentModeName(), '| available:', listModes().join(', '));
