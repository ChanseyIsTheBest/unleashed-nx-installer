// unleashed-nx-installer: the console's shader compiler, the port's thirdparty/uam in WebAssembly (wasm/unleashed_uam, built by
// wasm/src/unleashed/build_uam.sh). One instance a worker: uam is not reentrant.
export const VERTEX = 0, PIXEL = 4;

// uam's second word of flags as tools/deko3d/variants.py sets it by default: --hand-out and --share for every shader, --order for pixel shaders.
export const VARIANT_FLAGS = { [VERTEX]: 33554432 + 67108864 + 134217728, [PIXEL]: 33554432 + 67108864 + 134217728 + 16777216 };

const enc = new TextEncoder();

// variants.py, variant_text: a define for each constant whose value is not 0, after the first line. constants: [[id, value]]; bytes in and out.
export function variantText(glsl, constants) {
  const defines = enc.encode(constants.filter(([, v]) => v).map(([i, v]) => `#define SPIRV_CROSS_CONSTANT_ID_${i} ${v}u\n`).join(''));
  const line = glsl.indexOf(10) + 1, out = new Uint8Array(glsl.length + defines.length);
  out.set(glsl.subarray(0, line));
  out.set(defines, line);
  out.set(glsl.subarray(line), line + defines.length);
  return out;
}

// pack_shaders.py, components_read: [u32 x 3] the generic input components that a compiled pixel shader's header says it reads.
export function componentsRead(dksh) {
  const view = new DataView(dksh.buffer, dksh.byteOffset, dksh.length);
  const header = view.getUint32(8, true) + view.getUint32(view.getUint32(16, true) + 4, true);
  const masks = [0, 0, 0];
  for (let location = 0; location < 18; location++)
    for (let k = 0; k < 4; k++)
      if ((dksh[header + 24 + location] >> (2 * k)) & 3) masks[location >> 3] = (masks[location >> 3] | (1 << ((location % 8) * 4 + k))) >>> 0;
  return masks;
}

export async function loadUam(create, options = {}) {
  const m = await create(options);
  m._ur_uam_init();
  const put = (bytes) => {
    const p = m._malloc(bytes.length + 1);
    m.HEAPU8.set(bytes, p);
    m.HEAPU8[p + bytes.length] = 0;
    return p;
  };
  return {
    // glsl: text or UTF-8 bytes. Returns { dksh } or { error }.
    compile(stage, glsl, flags2 = 0) {
      const src = put(typeof glsl === 'string' ? enc.encode(glsl) : glsl), sizeAt = m._malloc(4);
      const out = m._ur_uam_compile(stage, flags2, src, sizeAt);
      const size = m.HEAPU32[sizeAt >> 2];
      m._free(src);
      m._free(sizeAt);
      if (!out) return { error: m.UTF8ToString(m._ur_uam_log()).trim() || 'uam gave no reason' };
      const dksh = m.HEAPU8.slice(out, out + size);
      m._ur_uam_free(out);
      return { dksh };
    },
    // FNV-1a 64: a variant's key, 16 lower-case hex digits
    key(bytes) {
      const src = put(bytes), at = m._malloc(8);
      m._ur_fnv1a64(src, bytes.length, at);
      const hex = (i) => m.HEAPU32[(at >> 2) + i].toString(16).padStart(8, '0');
      const key = hex(1) + hex(0);
      m._free(src);
      m._free(at);
      return key;
    },
  };
}

// A worker's job: every variant in `list` ([[[id, value], ...], ...]) of one shader. components: what the package says a pixel shader reads.
// Returns [{ key, dksh } or { error }], as variants.py's compile_shader.
export function compileVariants(uam, { hash, pixel, glsl, components, list }) {
  const stage = pixel ? PIXEL : VERTEX;
  return list.map((constants) => {
    const text = variantText(glsl, constants), name = `${hash} ${constants.map((c) => c.join(':')).join(' ')}`;
    const { dksh, error } = uam.compile(stage, text, VARIANT_FLAGS[stage]);
    if (error) return { error: `${name}: ${error}` };
    if (pixel && componentsRead(dksh).some((read, i) => (read & ~components[i]) !== 0)) return { error: `${name}: it reads input components that its entry does not name` };
    return { key: uam.key(text), dksh };
  });
}
