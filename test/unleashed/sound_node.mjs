// lib/ur_sound.js in Node: node test/unleashed/sound_node.mjs <in.csb|.cpk> <out.adxo> [...]; the port's tools/media/adx_opus.py --check and test_readers.py judge them.
import fs from 'node:fs';
import { makeSound } from '../../lib/ur_sound.js';
import { load } from './node_tools.mjs';

const m = await (await load.factory('unleashed_sound.mjs'))({ print: () => {}, printErr: () => {} });
for (let i = 2; i + 1 < process.argv.length; i += 2) {
  const bytes = new Uint8Array(fs.readFileSync(process.argv[i])), t = Date.now(), made = makeSound(m, bytes);
  if (!made) { console.log(`${process.argv[i]}: no sounds`); continue; }
  fs.writeFileSync(process.argv[i + 1], made.bytes);
  console.log(`${process.argv[i].split('/').pop()}: ${made.sounds} sounds (${made.kept} stay ADX), ${made.seconds.toFixed(1)} s in ${((Date.now() - t) / 1000).toFixed(1)} s; ` +
    `${(bytes.length / 1e6).toFixed(2)} -> ${(made.bytes.length / 1e6).toFixed(2)} MB; delay ${made.worst.delay}, level ${made.worst.level.toFixed(2)} dB, difference ${made.worst.difference.toFixed(1)} dB`);
}
