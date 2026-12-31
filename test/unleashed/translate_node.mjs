// The page's translator against the native one's dump (build/deko3d_shaders/spirv of the port): every HLSL text and table row.
//   node test/unleashed/translate_node.mjs <port folder>
import { readFileSync, readdirSync } from 'node:fs';
import create from '../../wasm/unleashed_hlsl.mjs';
import { translator } from '../../lib/ur_translate.js';
const port = process.argv[2];
const t = translator(await create(), readFileSync(`${port}/tools/XenosRecomp/XenosRecomp/shader_common.h`));
let n = 0;
for (const f of ['default.xex', 'default_patched.xex', 'shader_decompressed.ar']) { n = t.scan(readFileSync(`${port}/UnleashedRecompLib/private/${f}`)); console.log(f, n); }
const dump = `${port}/build/deko3d_shaders/spirv`;
const native = readdirSync(dump).filter((x) => x.endsWith('.hlsl')).length;
let same = 0; const bad = []; const t0 = Date.now();
for (let i = 0; i < n; i++) {
  const s = t.translate(i), name = `${s.hash}.${s.pixel ? 'ps' : 'vs'}`;
  try {
    const ok = readFileSync(`${dump}/${name}.hlsl`, 'utf8') === s.hlsl && readFileSync(`${dump}/${name}.row`, 'utf8').trim() === s.row.join(' ');
    if (ok) same++; else bad.push(name);
  } catch (e) { bad.push(name + ' (not in the dump)'); }
}
console.log(`${n} shaders here, ${native} native: ${same} the same text and row, ${bad.length} not, ${Date.now() - t0} ms`, bad.slice(0, 10));
process.exit(bad.length || n !== native ? 1 : 0);
