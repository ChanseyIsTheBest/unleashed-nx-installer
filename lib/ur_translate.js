// unleashed-nx-installer: the port's shader translator (wasm/unleashed_hlsl, wasm/src/unleashed/unleashed_hlsl.cpp).
// translator(module, common): common is the port's shader_common.h (bytes, release/shader_common.h).
export function translator(m, common) {
  const put = (bytes) => {
    const p = m._xr_malloc(bytes.length || 1);
    if (!p) throw new Error('out of memory');
    m.HEAPU8.set(bytes, p);
    return p;
  };
  const c = put(common);
  m._xr_include(c, common.length);
  m._xr_free(c);
  const dec = new TextDecoder();
  return {
    // The shader containers of one file, added to those found before. Returns how many there are in all.
    scan(bytes) {
      const p = put(bytes);
      const n = m._xr_scan(p, bytes.length);
      m._xr_free(p);
      return n;
    },
    // Shader i of the scan as it lies in the file: { hash, data }
    container(i) {
      const at = m._xr_data(i);
      return { hash: m.UTF8ToString(m._xr_hash(i)), data: m.HEAPU8.slice(at, at + m._xr_data_size(i)) };
    },
    clear() { m._xr_clear(); },
    // XXH3 64 of some bytes: 16 upper-case hex digits
    digest(bytes) {
      const p = put(bytes);
      const text = m.UTF8ToString(m._xr_digest(p, bytes.length));
      m._xr_free(p);
      return text;
    },
    // Shader i of the scan (sorted by hash): { hash, pixel, hlsl, row: [5 numbers] }
    translate(i) {
      const hash = m.UTF8ToString(m._xr_hash(i));
      if (!m._xr_translate(i)) throw new Error(`shader ${hash}: ${m.UTF8ToString(m._xr_error()) || 'the translator wrote nothing'}`);
      const at = m._xr_text();
      return {
        hash, pixel: m._xr_pixel() === 1,
        hlsl: dec.decode(m.HEAPU8.slice(at, at + m._xr_text_size())),
        row: m.UTF8ToString(m._xr_row()).split(' ').map(Number),
      };
    },
  };
}
