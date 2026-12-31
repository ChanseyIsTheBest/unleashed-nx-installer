// unleashed-nx-installer: what the shader workers do (ur_shader_worker.js on the page, test/unleashed/worker_node.mjs in Node). The tools of a job are loaded when
// the first one of its kind comes. Every answer is { id, ... } or { id, error }.
//   { op: 'shader', container, passes }                      -> { shader }        lib/ur_chain.js
//   { op: 'variants', hash, pixel, glsl, components, list }  -> { made }          lib/ur_uam.js
//   { op: 'wanted', files, shaders, level }                  -> { wanted }        lib/ur_py.js: which variants, by the port's own lists and py/predict.py
//   { op: 'train', samples, capacity }                       -> { dictionary }    lib/ur_zstd.js
//   { op: 'dictionary', dictionary, level }, { op: 'compress', list }  -> {}, { frames }    lib/ur_zstd.js
// `worn` in an answer: this worker has taken so much memory that a new one should go on (lib/ur_plan.js). Never between 'dictionary' and 'compress': it would be forgotten.
import { WORN_BYTES } from './ur_plan.js';
import { compileVariants, loadUam } from './ur_uam.js';
import { zstdTool } from './ur_zstd.js';

const quiet = () => ({ print: () => {}, printErr: () => {} });

// load: { factory(name) -> Promise<an Emscripten module's factory>, python() -> Promise<{ loadPyodide, index }>, readPy, readRelease, heap() -> bytes (the page's only) }
export function shaderWorker(load) {
  const kept = {};
  const once = (name, make) => (kept[name] ??= make());
  const uam = () => once('uam', async () => loadUam(await load.factory('unleashed_uam.mjs'), quiet()));
  const zstd = () => once('zstd', async () => zstdTool(await (await load.factory('unleashed_zstd.mjs'))(quiet())));
  const chain = () => once('chain', async () => {
    const [{ makeShader }, { translator }, { loadPython }] = await Promise.all([import('./ur_chain.js'), import('./ur_translate.js'), import('./ur_py.js')]);
    const { loadPyodide, index } = await load.python();
    const modules = {
      translator: translator(await (await load.factory('unleashed_hlsl.mjs'))(quiet()), await load.readRelease('shader_common.h')),
      dxc: await (await load.factory('dxc_web.mjs'))(quiet()), spirvCross: await (await load.factory('spirv_cross.mjs'))(quiet()),
      py: await loadPython(loadPyodide, index, load.readPy), uam: await uam(),
    };
    return { modules, make: (container, passes) => makeShader(container, modules, passes) };
  });
  const worn = () => load.heap?.() > WORN_BYTES;
  const jobs = {
    shader: async ({ container, passes }) => ({ shader: (await chain()).make(container, passes), worn: worn() }),
    wanted: async ({ files, shaders, level }) => {
      const { py, translator: t } = (await chain()).modules;
      py.inputs(files, (bytes) => t.digest(bytes));
      return { wanted: py.wanted(shaders, level) };
    },
    variants: async (job) => ({ made: compileVariants(await uam(), job), worn: worn() }),
    train: async ({ samples, capacity }) => ({ dictionary: (await zstd()).train(samples, capacity), worn: true }),
    dictionary: async ({ dictionary, level }) => { (await zstd()).use(dictionary, level); return {}; },
    compress: async ({ list }) => { const z = await zstd(); return { frames: list.map((bytes) => z.compress(bytes)) }; },
  };
  return async ({ id, op, ...job }) => {
    try {
      return { id, ...await jobs[op](job) };
    } catch (e) {
      return { id, error: e.message || String(e) };
    }
  };
}
