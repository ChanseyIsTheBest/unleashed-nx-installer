// unleashed-nx-installer: the files of the port's shaders, byte layouts as its tools write them:
//   deko3d_shaders.bin   "URDK" version 3 (tools/deko3d/pack_shaders.py)
//   deko3d_variants.bin  "URDV" version 1 (tools/deko3d/variants.py)
//   unleashed_shaders.bin   "URSF" version 1, both of them and the renderer's table (tools/deko3d/shader_file.py, gpu/shader_file.h)
export const DICTIONARY_BYTES = 256 << 10;
const enc = new TextEncoder();
const align = (n, to) => n + ((to - (n % to)) % to);

function head(view, magic, numbers) {
  new Uint8Array(view.buffer).set(enc.encode(magic), 0);
  numbers.forEach((n, i) => view.setUint32(4 + 4 * i, n, true));
}

// shaders: lib/ur_chain.js's, with `frame` (the GLSL as a zstd frame made with the dictionary) and `glslBytes`; sorted by hash.
export function shaderPackage(shaders, dictionary) {
  const tableAt = align(32 + dictionary.length, 8), dataAt = tableAt + 64 * shaders.length;
  const out = new Uint8Array(dataAt + shaders.reduce((n, s) => n + s.frame.length, 0)), view = new DataView(out.buffer);
  head(view, 'URDK', [3, shaders.length, dictionary.length, tableAt, dataAt, 0, 0]);
  out.set(dictionary, 32);
  let at = 0;
  shaders.forEach((s, i) => {
    const e = tableAt + 64 * i;
    view.setBigUint64(e, BigInt(`0x${s.hash}`), true);
    [at, s.frame.length, 0, s.glslBytes, 0, s.pixel ? 4 : 0, s.facts, ...s.components, ...s.bits].forEach((n, k) => view.setUint32(e + 8 + 4 * k, n, true));
    out.set(s.frame, dataAt + at);
    at += s.frame.length;
  });
  return out;
}

// variants: [{ key (16 hex digits), frame, size }], sorted by key.
export function variantPackage(variants, dictionary) {
  const tableAt = align(32 + dictionary.length, 16), dataAt = tableAt + 24 * variants.length;
  const out = new Uint8Array(dataAt + variants.reduce((n, v) => n + v.frame.length, 0)), view = new DataView(out.buffer);
  head(view, 'URDV', [1, variants.length, dictionary.length, tableAt, dataAt, 0, 0]);
  out.set(dictionary, 32);
  let at = 0;
  variants.forEach((v, i) => {
    const e = tableAt + 24 * i;
    view.setBigUint64(e, BigInt(`0x${v.key}`), true);
    [at, v.frame.length, v.size, 0].forEach((n, k) => view.setUint32(e + 8 + 4 * k, n, true));
    out.set(v.frame, dataAt + at);
    at += v.frame.length;
  });
  return out;
}

// compiler, chain: release/manifest.json's (the NRO's own: another one refuses the file). digest(bytes) -> XXH3 64, 16 hex digits.
// darkBits: port_passes.py's DARK_BITS: pack_shaders.py adds those a pixel shader tests to its row of the table.
export function shaderFile({ shaders, shadersBin, variantsBin, compiler, chain, darkBits, digest }) {
  const HEAD = 80, rowsAt = HEAD, shadersAt = rowsAt + 32 * shaders.length, variantsAt = shadersAt + align(shadersBin.length, 16);
  const out = new Uint8Array(variantsAt + variantsBin.length), view = new DataView(out.buffer);
  out.set(enc.encode('URSF'), 0);
  view.setUint32(4, 1, true);
  out.set(enc.encode(compiler), 8);
  view.setBigUint64(24, BigInt(`0x${chain}`), true);
  view.setBigUint64(32, BigInt(out.length), true);
  [shaders.length, rowsAt, shadersAt, shadersBin.length, variantsAt, variantsBin.length].forEach((n, i) => view.setUint32(40 + 4 * i, n, true));
  shaders.forEach((s, i) => {
    view.setBigUint64(rowsAt + 32 * i, BigInt(`0x${s.hash}`), true);
    [(s.row[0] | (s.bits[0] & darkBits)) >>> 0, ...s.row.slice(1), 0].forEach((n, k) => view.setUint32(rowsAt + 32 * i + 8 + 4 * k, n, true));
  });
  out.set(shadersBin, shadersAt);
  out.set(variantsBin, variantsAt);
  view.setBigUint64(64, BigInt(`0x${digest(out.subarray(HEAD))}`), true);
  view.setBigUint64(72, BigInt(`0x${digest(out.subarray(0, 72))}`), true);
  return out;
}
