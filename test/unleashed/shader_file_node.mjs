// The whole shader step in Node: the player's three files -> unleashed_shaders.bin (lib/ur_shaders.js), and the shaders' texts for compare_shaders.py.
//   node test/unleashed/shader_file_node.mjs <folder with default.xex, default_patched.xex, shader_decompressed.ar> <out.bin> [--texts=<folder>] [--threads=4] [--variants=N]
import fs from 'node:fs';
import path from 'node:path';
import { makeShaderFile } from '../../lib/ur_shaders.js';
import { load, mainTools, start } from './node_tools.mjs';

const [folder, out] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const option = (name, value) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || `=${value}`).split('=')[1];
const files = Object.fromEntries(['default.xex', 'default_patched.xex', 'shader_decompressed.ar'].map((n) => [n, new Uint8Array(fs.readFileSync(path.join(folder, n)))]));
const t0 = Date.now(), time = () => `${((Date.now() - t0) / 1000).toFixed(0)} s`;
let last = '';
const few = Number(option('variants', 0));
const made = await makeShaderFile({
  files, start, workers: { translate: Number(option('threads', 4)), compile: Number(option('threads', 4)) }, tools: await mainTools(),
  release: { manifest: JSON.parse(new TextDecoder().decode(await load.readRelease('manifest.json'))), recorded: await load.readRelease('pipeline_state_cache.h'), lean: await load.readRelease('scene_lean_shaders.inl') },
  log: (text) => console.log(`${time()}: ${text}`),
  progress: (step, f) => { const text = `${step} ${Math.floor(f * 10) * 10} %`; if (text !== last) console.log(`${time()}: ${last = text}`); },
  choose: (w) => (few ? Object.fromEntries(Object.entries(w.variants).slice(0, few)) : w.variants),
});
fs.writeFileSync(out, made.file);
console.log(`${time()}: ${made.shaders} shaders, ${made.variants} variants, ${made.failed.length} failed, ${(made.file.length / 1e6).toFixed(1)} MB`, made.failed.slice(0, 5));
const texts = option('texts', '');
if (texts) {
  fs.mkdirSync(texts, { recursive: true });
  for (const s of made.made) fs.writeFileSync(path.join(texts, `${s.pixel ? 'ps' : 'vs'}_${s.hash}.glsl`), s.glsl);
  fs.writeFileSync(path.join(texts, 'rows.json'), JSON.stringify(made.made.map(({ glsl, frame, ...rest }) => rest)));
}
process.exit(made.failed.length ? 1 : 0);
