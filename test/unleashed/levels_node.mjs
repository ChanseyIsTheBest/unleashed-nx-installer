// The variants of each coverage level (lib/ur_shaders.js, LEVELS) for shaders that shader_file_node.mjs --texts= wrote: what py/page.py gives in Pyodide.
//   node test/unleashed/levels_node.mjs <folder with shader_decompressed.ar> <texts folder> [<out.json>]
import fs from 'node:fs';
import path from 'node:path';
import { loadPython } from '../../lib/ur_py.js';
import { LEVELS } from '../../lib/ur_shaders.js';
import { load, mainTools } from './node_tools.mjs';

const [folder, texts, out] = process.argv.slice(2);
const { translator } = await mainTools(), { loadPyodide, index } = await load.python(), py = await loadPython(loadPyodide, index, load.readPy);
py.inputs({ archive: new Uint8Array(fs.readFileSync(path.join(folder, 'shader_decompressed.ar'))), recorded: await load.readRelease('pipeline_state_cache.h'),
  lean: await load.readRelease('scene_lean_shaders.inl') }, (bytes) => translator.digest(bytes));
const registers = py.pyodide.runPython('import json, page\nlambda text: json.dumps(sorted(page.predict.registers(text)))');
const rows = JSON.parse(fs.readFileSync(path.join(texts, 'rows.json'), 'utf8')).map((s) => {
  const text = fs.readFileSync(path.join(texts, `${s.pixel ? 'ps' : 'vs'}_${s.hash}.glsl`), 'utf8');
  return [s.hash, s.pixel, s.facts, s.components, s.bits, s.row[0], text.includes('SPIRV_CROSS_CONSTANT_ID_909'), s.row[4], JSON.parse(registers(text))];
});
const made = {};
for (const [name, level] of Object.entries(LEVELS)) {
  const t = Date.now(), w = py.wanted(rows, level);
  made[name] = w.variants;
  console.log(`${name}: ${Object.values(w.variants).reduce((n, v) => n + v.length, 0)} variants, ${w.known} without the guesses, ${w.pipelines} pipelines, ${w.lists} lists without code; ${Date.now() - t} ms`);
}
if (out) fs.writeFileSync(out, JSON.stringify(made));
process.exit(0);
