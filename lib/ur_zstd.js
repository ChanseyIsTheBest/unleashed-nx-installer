// unleashed-nx-installer: zstd with a dictionary (wasm/unleashed_zstd, wasm/src/unleashed/zstd_wasm.c).
export function zstdTool(m) {
  const put = (bytes) => {
    const p = m._zu_malloc(bytes.length);
    if (!p) throw new Error('out of memory');
    m.HEAPU8.set(bytes, p);
    return p;
  };
  return {
    // A dictionary of at most `capacity` bytes from samples (an array of bytes); null when zstd finds nothing to learn.
    train(samples, capacity) {
      const total = samples.reduce((n, s) => n + s.length, 0);
      const data = m._zu_malloc(total), sizes = m._zu_malloc(samples.length * 4), out = m._zu_malloc(capacity);
      if (!data || !sizes || !out) throw new Error('out of memory');
      let at = data;
      samples.forEach((s, i) => { m.HEAPU8.set(s, at); at += s.length; m.HEAPU32[(sizes >> 2) + i] = s.length; });
      const n = m._zu_train(out, capacity, data, sizes, samples.length);
      const dictionary = n ? m.HEAPU8.slice(out, out + n) : null;
      [data, sizes, out].forEach((p) => m._zu_free(p));
      return dictionary;
    },
    use(dictionary, level) {
      const p = put(dictionary);
      const good = m._zu_use(p, dictionary.length, level);
      m._zu_free(p);
      if (!good) throw new Error('zstd refused its dictionary');
    },
    compress(bytes) {
      const src = put(bytes), capacity = m._zu_bound(bytes.length), out = m._zu_malloc(capacity);
      const n = out ? m._zu_compress(out, capacity, src, bytes.length) : 0;
      const frame = n ? m.HEAPU8.slice(out, out + n) : null;
      m._zu_free(src);
      m._zu_free(out);
      if (!frame) throw new Error('zstd could not compress a shader');
      return frame;
    },
    decompress(frame, size) {
      const src = put(frame), out = m._zu_malloc(size);
      const n = m._zu_decompress(out, size, src, frame.length);
      const bytes = n === size ? m.HEAPU8.slice(out, out + n) : null;
      m._zu_free(src);
      m._zu_free(out);
      return bytes;
    },
  };
}
