// unleashed-nx-installer: wasm/unleashed_files (the port's XexPatcher and x_decompress, and XXH3) for JavaScript.
//   hash(chunks)            16 hex digits: XXH3 of the pieces together, as in release/files.json
//   hasher() -> { add(bytes), end() }   the same, piece by piece (one at a time in a module)
//   patch(xex, xexp)        patched/default.xex, as install/installer.cpp makes it
//   unpack(ar)              game/shader.ar unpacked
const PATCH_ERRORS = ['', 'a file could not be opened', 'a file could not be written', 'default.xex is of an unsupported kind', 'default.xex is damaged',
  'default.xexp is damaged', 'default.xexp does not belong to this default.xex', 'the patch did not apply', 'the patch is of an unsupported kind'];

export function filesTool(m) {
  const PIECE = 4 << 20;
  let room = 0;
  const add = (bytes) => {
    room ||= m._uf_malloc(PIECE);
    if (!room) throw new Error('the browser is out of memory');
    for (let at = 0; at < bytes.length; at += PIECE) {
      const part = bytes.subarray(at, at + PIECE);
      m.HEAPU8.set(part, room);
      m._uf_hash_add(room, part.length);
    }
  };
  const result = () => {
    const out = m.HEAPU8.slice(m._uf_out(), m._uf_out() + m._uf_out_size());
    m._uf_done();
    return out;
  };
  const hasher = () => { m._uf_hash_start(); return { add, end: () => m.UTF8ToString(m._uf_hash_end()) }; };
  return {
    hasher,
    hash(chunks) { const h = hasher(); chunks.forEach(add); return h.end(); },
    patch(xex, xexp) {
      const a = m._uf_malloc(xex.length), b = m._uf_malloc(xexp.length);
      m.HEAPU8.set(xex, a);
      m.HEAPU8.set(xexp, b);
      const bad = m._uf_patch(a, xex.length, b, xexp.length);
      m._uf_free(a);
      m._uf_free(b);
      if (bad) throw new Error(`the title update does not go onto this game: ${PATCH_ERRORS[bad] || bad}`);
      return result();
    },
    unpack(ar) {
      m.FS.writeFile('/in', ar);
      if (m._uf_unpack()) throw new Error('shader.ar cannot be unpacked');
      return result();
    },
  };
}
