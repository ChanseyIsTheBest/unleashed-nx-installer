// unleashed-nx-installer: a sound file of the game (.csb, .cpk) as NAME.adxo, its music and voices as Opus (wasm/src/unleashed/sound_wasm.cpp, the port's
// tools/media/adx_opus.py). makeSound(module, bytes, { stereo, mono }) -> { bytes, sounds, kept, seconds, worst: { delay, level, difference } }, or null: no ADX in it.
// `taken` is called as soon as `bytes` is not needed any more.
export function makeSound(m, bytes, { stereo = 128, mono = 64, progress = null, taken = null } = {}) {
  const size = bytes.length, file = m._us_malloc(size);
  m.HEAPU8.set(bytes, file);
  taken?.();
  const check = (n) => { if (n < 0) throw new Error(m.UTF8ToString(m._us_error())); return n; };
  try {
    const count = check(m._us_open(file, size));
    if (!count) return null;
    let made = 0;
    for (let i = 0; i < count; i++) {
      made += check(m._us_make(i, stereo, mono));
      progress?.((i + 1) / count);
    }
    const seconds = m._us_seconds();
    check(m._us_finish());
    if (!m._us_out_size()) return null;
    return { bytes: m.HEAPU8.slice(m._us_out(), m._us_out() + m._us_out_size()), sounds: made, kept: count - made, seconds,
      worst: { delay: m._us_worst(0), level: m._us_worst(1), difference: m._us_worst(2) } };
  } finally {
    m._us_free(file);
  }
}

// A movie's sound, one or two streams in stereo or 5.1, as Opus in stereo (the port's tools/media/sfd_sound.py; its docs/SWITCH-DEKO3D.md, "The movies' sound"):
//   const sound = movieSound(module);  sound.add(bytes) for each piece of the .sfd from its start on;  sound.end()
// -> null: it has none; or { sounds, table, runs, data (Uint8Arrays, as the file wants them; the table's offsets count from the start of `data`), zero: Float64Array
// (offset and length of what the game is not to see any more, in order), worst: { delay, level, difference } }. close() when it does not come to the end.
const STEP = 1 << 20;
export function movieSound(m, { stereo = 128, mono = 64 } = {}) {
  const check = (n) => { if (n < 0) throw new Error(m.UTF8ToString(m._us_error())); return n; };
  let room = m._us_malloc(STEP), at = 0;
  const close = () => { if (room) m._us_free(room); room = 0; };
  m._us_movie_open(stereo, mono);
  return {
    // (Each piece but the last one is whole packs: ur_movie.js reads 8 MB at a time.)
    add(bytes) {
      for (let i = 0; i < bytes.length; i += STEP) {
        const part = bytes.subarray(i, i + STEP);
        m.HEAPU8.set(part, room);
        check(m._us_movie_piece(room, part.length, at));
        at += part.length;
      }
    },
    end() {
      const sounds = check(m._us_movie_end());
      close();
      if (!sounds) return null;
      const [table, runs, zero, data] = [0, 1, 2, 3].map((k) => m.HEAPU8.slice(m._us_movie(k), m._us_movie(k) + m._us_movie_size(k)));
      return { sounds, table, runs, zero: new Float64Array(zero.buffer), data, worst: { delay: m._us_worst(0), level: m._us_worst(1), difference: m._us_worst(2) } };
    },
    close,
  };
}
