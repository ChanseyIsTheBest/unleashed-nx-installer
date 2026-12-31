// unleashed-nx-installer: one of the game's shaders through the port's own chain (tools/deko3d/game_shaders.py), in a worker:
//   wasm/unleashed_hlsl   the port's XenosRecomp: container -> HLSL and the shader's row of the renderer's table (the same text)
//   wasm/dxc_web          DXC v2025.1, HLSL -> SPIR-V. The native chain has DXC 1.8.2407, so some shaders' text differs (docs/shaders.md).
//                         Its arguments are fixed: the port's -D are #define lines here, and the y flip of a vertex shader is taken back (lib/ur_spirv.js)
//   wasm/spirv_cross      SPIR-V -> Vulkan GLSL
//   py/                   the port's own passes -> the GLSL that the NRO's package holds
//   wasm/unleashed_uam    once for a pixel shader, to see which input components it reads (pack_shaders.py, input_components)
import { stripDebug, undoInvertY } from './ur_spirv.js';
import { PIXEL } from './ur_uam.js';

const DEFINES = '#define UNLEASHED_DEKO3D 1\n#define UNLEASHED_RECOMP 1\n';

// modules: { translator (lib/ur_translate.js), dxc, spirvCross, py (lib/ur_py.js), uam (lib/ur_uam.js) }; passes: pack_shaders.py's PASSES.
// container: the shader's bytes. Returns what lib/ur_package.js packs:
//   { hash, pixel, glsl (UTF-8), bits: [4], row: [5], facts, components: [3] }, and `registers` for py/predict.py
export function makeShader(container, modules, passes) {
  const { translator, dxc, spirvCross, py, uam } = modules;
  translator.clear();
  if (translator.scan(container) !== 1) throw new Error('not one shader');
  const { hash, pixel, hlsl, row } = translator.translate(0);
  dxc.FS.writeFile('/s.hlsl', DEFINES + hlsl);
  const code = dxc.ccall('compile', 'number', ['string', 'string', 'number'], ['/s.hlsl', '/s.spv', pixel ? 0 : 1]);
  if (code !== 0) throw new Error(`${hash}: DXC refused it (${code})`);
  const spirv = stripDebug(pixel ? dxc.FS.readFile('/s.spv') : undoInvertY(dxc.FS.readFile('/s.spv')));
  spirvCross.FS.writeFile('/s.spv', spirv);
  const cross = (...extra) => spirvCross.callMain(['/s.spv', '--version', '460', '--vulkan-semantics', '--relax-nan-checks', ...extra, '--output', '/s.glsl']);
  // (lib/chain.js: with this DXC's SPIR-V, SPIRV-Cross needs more than its three rounds for a few shaders.)
  if (cross() && cross('--force-recompile-max-debug-iterations', '16')) throw new Error(`${hash}: SPIRV-Cross refused it`);
  const vulkan = spirvCross.FS.readFile('/s.glsl', { encoding: 'utf8' });
  const [text, bits, registers] = py.glsl(vulkan, pixel, hash, passes);
  const [other, kills, read] = py.facts(spirv);
  let components = [0, 0, 0];
  if (pixel) components = py.components(uam.compile(PIXEL, py.openText(text)).dksh ?? null, read);
  return {
    hash, pixel, glsl: new TextEncoder().encode(text), bits: bits.map(Number), row,
    facts: (1 | (other ? 2 : 0) | (Math.min(kills, 255) << 8)) >>> 0, components: components.map(Number), registers: registers.map(Number),
  };
}
