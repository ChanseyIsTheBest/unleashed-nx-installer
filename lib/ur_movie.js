// unleashed-nx-installer: one of the game's movies (.sfd: CRI Sofdec, an MPEG-1 program stream with MPEG-1 video and ADX sound) as NAME.sfd.hevc.lz4b: its pictures as
// H.265, its sound as Opus, everything else in it kept, in ZXC blocks of 256 KB. The same file as the port's tools/media/sfd_hevc.py, sfd_sound.py and pack_files.cpp make on a PC (the format
// and the reasons are written there; UnleashedRecomp/media/movie_file.cpp reads it). From rr6-nx-installer's lib/sfdh.js (GPL-3.0; the idea is
// culdcept-nx-installer's), here piece by piece: the opening alone is 716 MB.
import { BlockWriter, crc32 } from './ur_blocks.js';
import { memoryStore } from './ur_scratch.js';
import { giveBack } from './ur_sources.js';

const VIEW_BLOCK = 128 * 1024, TAG_BYTES = 10, QUANT_BYTE = 0x08, KEYFRAME = 0x80000000, HEADER_BYTES = 128, SOUND_BYTES = 64, RUN_BYTES = 16, PACK_BLOCK = 256 * 1024;
const PIECE = 8 << 20;
export const GOP = 120;

const b5 = (d, p) => ((d[p] >> 1) & 7) * 1073741824 + ((d[p + 1] << 7) | (d[p + 2] >> 1)) * 32768 + ((d[p + 3] << 7) | (d[p + 4] >> 1));

// The program stream read once from start to end: `picture(q, bytes)` for every coded picture, with the video stream's bytes from the end of the one before to its own
// end, `piece(bytes)` for every piece of the file as read. Returns { size, videoBytes, pictures, width, height, rate, fps }.
// q: { disp, quant (file offset), tag: [offset, bytes in the first packet, distance of the second], zero: [[offset, length]] }
async function readSofdec(file, { picture, piece, signal }) {
  let runs = [], total = 0;                 // [stream offset, file offset, length] of the video packets still needed
  let es = new Uint8Array(1 << 20), esAt = 0, esEnd = 0, scan = 0;  // the stream's bytes [esAt, esEnd)
  let marks = [], low = null, high = null;  // time stamps: of the first and the last picture shown
  let gopBase = 0, inGop = 0, cur = null, count = 0, seq = null;
  const seen = [];

  const ranges = (from, length) => {
    const out = [];
    for (const [e, f, n] of runs) {
      if (e + n <= from) continue;
      if (length <= 0 || e >= from + length) break;
      const a = Math.max(from, e), b = Math.min(from + length, e + n);
      const last = out[out.length - 1];
      if (last && last[0] + last[1] === f + a - e) last[1] += b - a;
      else out.push([f + a - e, b - a]);
    }
    return out;
  };
  const close = async (end) => {
    if (!cur || cur.slice === null || cur.done) return;
    cur.done = true;
    if (end - (cur.slice + 4) < 1 + TAG_BYTES) throw new Error('a picture too small for a tag');
    // (a tag across two packets that follow each other without a gap would be one range: the port's tool counts packets, so does this)
    const tag = [];
    for (const [e, f, n] of runs) {
      const a = Math.max(cur.slice + 5, e), b = Math.min(cur.slice + 5 + TAG_BYTES, e + n);
      if (a < b) tag.push([f + a - e, b - a]);
    }
    if (tag.length > 2) throw new Error('a tag in more than two packets');
    const second = tag.length === 2 ? tag[1][0] - tag[0][0] : 0;
    if (second > 0xffff) throw new Error('a tag whose halves lie too far apart');
    const q = { disp: cur.disp, quant: ranges(cur.slice + 4, 1)[0][0], tag: [tag[0][0], tag[0][1], second], zero: ranges(cur.slice + 5, end - cur.slice - 5) };
    count++;
    await picture(q, es.subarray(0, end - esAt));
    // Everything before the picture's end has been used.
    es.copyWithin(0, end - esAt, esEnd - esAt);
    esAt = end;
    while (runs.length && runs[0][0] + runs[0][2] <= end) runs.shift();
  };
  const parse = async (last) => {
    // Start codes up to three bytes before the end of what is there; a picture header needs two bytes more, the sequence header eight.
    for (;;) {
      let p = scan - esAt;
      const n = esEnd - esAt - (last ? 3 : 8);
      while (p < n && !(es[p] === 0 && es[p + 1] === 0 && es[p + 2] === 1)) p += es[p + 2] > 1 ? 3 : 1;
      if (p >= n) { scan = esAt + Math.max(p, 0); return; }
      const at = esAt + p, c = es[p + 3];
      scan = at + 3;
      if (c === 0) {
        const tref = (es[p + 4] << 2) | (es[p + 5] >> 6);
        await close(at);
        cur = { disp: gopBase + tref, slice: null, done: false };
        inGop++;
        if (seen[cur.disp]) throw new Error('two pictures with one place');
        seen[cur.disp] = true;
        while (marks.length && marks[0][0] <= at) {
          const mark = [cur.disp, marks.shift()[1]];
          if (!low || mark[0] < low[0]) low = mark;
          if (!high || mark[0] > high[0]) high = mark;
        }
      } else if (c <= 0xaf) {
        if (cur && cur.slice === null) cur.slice = at;
      } else {
        if (c === 0xb3 && !seq) {
          seq = { width: (es[p + 4] << 4) | (es[p + 5] >> 4), height: ((es[p + 5] & 15) << 8) | es[p + 6],
            rate: [0, 24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60][es[p + 7] & 15] || 30 };
        }
        await close(at);
        if (c === 0xb8) { gopBase += inGop; inGop = 0; }
      }
    }
  };
  const video = (data, offset) => {
    if (esEnd - esAt + data.length > es.length) {
      const more = new Uint8Array(Math.max(es.length * 2, esEnd - esAt + data.length));
      more.set(es.subarray(0, esEnd - esAt));
      es = more;
    }
    es.set(data, esEnd - esAt);
    runs.push([esEnd, offset, data.length]);
    esEnd += data.length;
    total += data.length;
  };

  // The packs. d: what is left of the last piece, then the next one; d[0] is the file's byte `base`. (What is left is a packet at most.)
  const room = new Uint8Array(Math.min(file.size, PIECE) + (1 << 17));
  let d = room.subarray(0, 0), base = 0;
  for (let next = 0; next < file.size;) {
    signal?.throwIfAborted();
    const more = await file.read(next, Math.min(PIECE, file.size - next));
    if (!more.length) throw new Error('the file could not be read to its end');
    piece?.(more);
    next += more.length;
    room.set(more, d.length);
    d = room.subarray(0, d.length + more.length);
    giveBack(more);
    const last = next === file.size, enough = last ? d.length : d.length - 70000;  // (a packet is at most 65541 bytes)
    let i = 0;
    while (i < enough && i + 4 <= d.length) {
      if (d[i] !== 0 || d[i + 1] !== 0 || d[i + 2] !== 1) { i++; continue; }
      const id = d[i + 3];
      if (id === 0xba) { i += (d[i + 4] >> 6) === 1 ? 14 + (d[i + 13] & 7) : 12; continue; }
      if (id < 0xbb) { i += 4; continue; }
      const length = ((d[i + 4] << 8) | d[i + 5]) + 6;
      if (id >= 0xe0 && id <= 0xef) {
        let p = i + 6;
        while (d[p] === 0xff) p++;
        if ((d[p] >> 6) === 1) p += 2;
        const f = d[p] >> 4;
        if (f === 2 || f === 3) marks.push([esEnd, b5(d, p)]);
        if (f === 2) p += 5;
        else if (f === 3) p += 10;
        else if (d[p] === 0x0f) p += 1;
        else throw new Error(`a video packet header at ${base + i} that cannot be read`);
        const end = Math.min(i + length, d.length);
        if (end > p) video(d.subarray(p, end), base + p);
      }
      i += length;
    }
    const used = Math.min(i, d.length);
    base += used;
    room.copyWithin(0, used, d.length);
    d = room.subarray(0, d.length - used);
    await parse(last);
  }
  await close(esEnd);
  if (!seq || !count) throw new Error('no MPEG-1 video in it');
  for (let i = 0; i < seen.length; i++) if (!seen[i]) throw new Error('its pictures\' places are not 0 to N - 1');
  if (seen.length !== count) throw new Error('a picture without slices');
  // The rate of the pictures by the time stamps; the sequence header's when they say nothing.
  let fps = seq.rate;
  if (low && high && high[0] > low[0] && high[1] > low[1]) {
    const measured = (high[0] - low[0]) / ((high[1] - low[1]) / 90000);
    fps = [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60].reduce((a, b) => (Math.abs(b - measured) < Math.abs(a - measured) ? b : a));
  }
  return { size: file.size, videoBytes: total, pictures: count, ...seq, fps };
}

// file { size, read(offset, length) -> Promise<Uint8Array> }; tools { mpeg1 (wasm/mpeg1), lz4 (wasm/lz4), zxc (lib/ur_blocks.js zxcTool), encoder (openEncoder below),
// store (lib/ur_scratch.js, openStore: where the encoded pictures wait; the memory when left out), sound (() -> Promise<lib/ur_sound.js's movieSound>; left out: the game's own
// sound stays in the file) }.
// Returns { chunks: [Uint8Array, or a part of the store], scratch (the store's name, to drop when the chunks are written), bytes, hash, pictures, width, height, fps, h265,
// tries, psnr } or throws.
export async function convertMovie(file, tools, { hasher = null, signal = null, progress = () => {}, fraction = 0.35, meanPsnr = 42, minPsnr = 30, tries = 3 } = {}) {
  const { mpeg1, lz4, zxc, encoder, store: open = memoryStore, sound: openSound = null } = tools;
  // Once through for the places of everything (the check sum and the sound on the way), then once for each encoding: the encoder has to know the size and the rate beforehand.
  const quant = [], zero = [], tags = [], h = hasher?.();
  let sound = await openSound?.();
  const info = await readSofdec(file, {
    signal,
    piece: (bytes) => { h?.add(bytes); sound?.add(bytes); },
    picture: async (q) => {
      quant.push(q.quant);
      tags.push([q.tag[0], q.disp, q.tag[1], q.tag[2]]);
      for (const z of q.zero) zero.push(z);
    },
  });
  const track = sound?.end() ?? null;
  sound = null;  // (its WebAssembly may go)
  const hash = h?.end() ?? null, kbps = info.videoBytes * 8 / (info.pictures / info.fps) / 1000;
  let store = null, best = null, at = fraction, tried = 0;
  try {
    for (;;) {
      store = await open();
      const { frames, psnr } = await encodeOnce(Math.max(200, kbps * at));
      tried++;
      // Not good enough: again with more bits, and the better one is kept. (About 5 dB for twice as many.)
      const last = best;
      if (!best || !psnr || psnr.mean > best.psnr.mean) best = { frames, psnr, store };
      await (best.store === store ? last?.store : store)?.drop();
      store = null;
      const gap = psnr ? Math.max(meanPsnr - psnr.mean, minPsnr - psnr.min) : 0;
      if (gap <= 0 || tried >= tries) break;
      at *= Math.min(2, Math.max(1.3, 2 ** (gap / 5)));
    }
    const { frames, psnr } = best, h265 = best.store.size;
    const made = await write(file, info, { quant, zero, tags, track }, frames, best.store, { lz4, zxc, signal });
    return { ...made, hash, pictures: info.pictures, width: info.width, height: info.height, fps: info.fps, h265, sound: track && { streams: track.sounds, bytes: track.data.length, ...track.worst }, tries: tried, psnr };
  } catch (e) {
    await store?.drop();
    await best?.store.drop();
    throw e;
  }

  async function encodeOnce(rate) {
    // keep(data): an encoded picture, in order -> what `write` has to know of it.
    const keep = (data) => { store.write(data); return { length: data.length, sum: crc32(data) }; };
    const encode = await encoder({ width: info.width, height: info.height, fps: info.fps, kbps: rate, gop: GOP, keep });
    if (mpeg1._mpeg1_open(info.width, info.height) < 0) throw new Error('the MPEG-1 decoder did not open');
    let room = 1 << 20, input = mpeg1._mpeg1_malloc(room), shown = 0, read = 0, pictures = 0;
    const yuv = info.width * info.height * 3 / 2;
    // (The picture as it lies in the decoder: `add` copies it before it waits for anything.)
    const show = async () => { const p = mpeg1._mpeg1_picture(); await encode.add(mpeg1.HEAPU8.subarray(p, p + yuv)); shown++; };
    let made;
    try {
      await readSofdec(file, {
        signal,
        piece: (bytes) => progress((read += bytes.length) / file.size, tried),
        picture: async (q, bytes) => {
          pictures++;
          if (bytes.length > room) {
            mpeg1._mpeg1_free(input);
            input = mpeg1._mpeg1_malloc(room = bytes.length * 2);
          }
          mpeg1.HEAPU8.set(bytes, input);
          const r = mpeg1._mpeg1_decode(input, bytes.length);
          if (r < 0) throw new Error(`picture ${pictures - 1} cannot be decoded`);
          if (r === 1) await show();
        },
      });
      while (mpeg1._mpeg1_decode(input, 0) === 1) await show();
      if (shown !== info.pictures) throw new Error(`${shown} pictures decoded of ${info.pictures}`);
      made = await encode.finish();
    } finally {
      encode.close();
      mpeg1._mpeg1_free(input);
      mpeg1._mpeg1_close();
    }
    if (made.frames.length !== info.pictures) throw new Error(`${made.frames.length} H.265 frames for ${info.pictures} pictures`);
    if (!made.frames[0].key) throw new Error('the first H.265 frame is not a keyframe');
    return made;
  }
}

async function write(file, info, { quant, zero, tags, track }, frames, store, { lz4, zxc, signal }) {
  // The game's view of the file without the tags, in LZ4 blocks of 128 KB.
  const n = file.size, count = Math.ceil(n / VIEW_BLOCK), view = [], index = new Uint8Array(8 * count), iv = new DataView(index.buffer);
  const src = lz4._lz4_malloc(VIEW_BLOCK), dst = lz4._lz4_malloc(VIEW_BLOCK);
  // Zeros over the parts [offset(i), length(i)) of a list, in the order of the file, that lie in b, the file's bytes from `at` on.
  const wiper = (count, offset, length) => {
    let i = 0;
    return (b, at) => {
      for (const end = at + b.length; i < count && offset(i) < end; i++) {
        const last = offset(i) + length(i), a = Math.max(offset(i), at), z = Math.min(last, end);
        if (a < z) b.fill(0, a - at, z - at);
        if (last > end) break;
      }
    };
  };
  const wipe = [wiper(zero.length, (i) => zero[i][0], (i) => zero[i][1])];
  if (track) wipe.push(wiper(track.zero.length / 2, (i) => track.zero[2 * i], (i) => track.zero[2 * i + 1]));
  let qi = 0, viewBytes = 0;
  try {
    const PIECES = PIECE / VIEW_BLOCK;
    for (let i = 0; i < count; i += PIECES) {
      signal?.throwIfAborted();
      const piece = await file.read(i * VIEW_BLOCK, Math.min(PIECE, n - i * VIEW_BLOCK));
      for (let k = 0; k * VIEW_BLOCK < piece.length; k++) {
        const at = (i + k) * VIEW_BLOCK, b = piece.subarray(k * VIEW_BLOCK, (k + 1) * VIEW_BLOCK), end = at + b.length;
        for (const w of wipe) w(b, at);
        while (qi < quant.length && quant[qi] < end) b[quant[qi++] - at] = QUANT_BYTE;
        lz4.HEAPU8.set(b, src);
        const packed = lz4._lz4_compress(src, b.length, dst, b.length - 1, 12);
        const data = packed > 0 ? lz4.HEAPU8.slice(dst, dst + packed) : b.slice();
        view.push(data);
        iv.setUint32((i + k) * 8, data.length, true);
        iv.setUint32((i + k) * 8 + 4, crc32(data), true);
        viewBytes += data.length;
      }
      giveBack(piece);
    }
  } finally {
    lz4._lz4_free(src);
    lz4._lz4_free(dst);
  }
  if (qi !== quant.length) throw new Error('a picture outside the file');

  const tagsAt = HEADER_BYTES + index.length, framesAt = tagsAt + 16 * tags.length, soundsAt = framesAt + 16 * frames.length,
    blocksAt = soundsAt + (track ? track.table.length + track.runs.length : 0);
  const tables = new Uint8Array(blocksAt - HEADER_BYTES), tv = new DataView(tables.buffer);
  tables.set(index);
  tags.forEach(([offset, disp, first, second], i) => {
    const o = index.length + 16 * i;
    tv.setBigUint64(o, BigInt(offset), true);
    tv.setUint32(o + 8, disp, true);
    tv.setUint16(o + 12, first, true);
    tv.setUint16(o + 14, second, true);
  });
  const front = blocksAt + viewBytes;
  let total = front;
  frames.forEach((f, i) => {
    const o = index.length + 16 * tags.length + 16 * i;
    tv.setBigUint64(o, BigInt(total), true);
    tv.setUint32(o + 8, (f.length | (f.key ? KEYFRAME : 0)) >>> 0, true);
    tv.setUint32(o + 12, f.sum, true);
    total += f.length;
  });
  if (total !== front + store.size) throw new Error('the encoded pictures are not all there');
  if (track) {
    // Its packets go behind the pictures.
    const table = tables.subarray(soundsAt - HEADER_BYTES);
    table.set(track.table);
    table.set(track.runs, track.table.length);
    for (let i = 0; i < track.sounds; i++) { const o = soundsAt - HEADER_BYTES + SOUND_BYTES * i + 24; tv.setBigUint64(o, tv.getBigUint64(o, true) + BigInt(total), true); }
    store.write(track.data);
    total += track.data.length;
  }
  const head = new Uint8Array(HEADER_BYTES), v = new DataView(head.buffer);
  head.set(Uint8Array.from('URSFDH02', (c) => c.charCodeAt(0)));
  v.setUint32(8, track ? 4 : 3, true);
  v.setUint32(12, 1, true);
  v.setBigUint64(16, BigInt(n), true);
  v.setBigUint64(24, BigInt(total), true);
  v.setUint32(32, VIEW_BLOCK, true);
  v.setUint32(36, count, true);
  v.setBigUint64(40, BigInt(HEADER_BYTES), true);
  v.setBigUint64(48, BigInt(blocksAt), true);
  v.setUint32(56, tags.length, true);
  v.setUint32(60, frames.length, true);
  v.setBigUint64(64, BigInt(tagsAt), true);
  v.setBigUint64(72, BigInt(framesAt), true);
  v.setUint32(80, info.width, true);
  v.setUint32(84, info.height, true);
  v.setUint32(88, Math.round(info.fps * 1000), true);
  v.setUint32(92, crc32(tables), true);
  if (track) { v.setUint32(96, track.sounds, true); v.setUint32(100, track.runs.length / RUN_BYTES, true); v.setBigUint64(104, BigInt(soundsAt), true); }
  v.setUint32(HEADER_BYTES - 4, crc32(head.subarray(0, HEADER_BYTES - 4)), true);

  // The pictures and the sound are not tried with ZXC, so all but the first of them stand in the file as they do in the store: that part of it is handed on, not copied.
  const chunks = [];
  const out = new BlockWriter(total, PACK_BLOCK, zxc, (bytes) => chunks.push(bytes), (from, length) => {
    const last = chunks[chunks.length - 1], at = from - front;
    if (last.to === at) last.to += length; else chunks.push({ from: at, to: at + length });
  });
  out.write(head);
  out.write(tables);
  for (let i = 0; i < view.length; i++) { out.write(view[i]); view[i] = null; }
  for (let i = 0; i < store.size; i += PIECE) { signal?.throwIfAborted(); const piece = store.read(i, PIECE); out.write(piece, false); giveBack(piece); }
  const bytes = out.finish();
  await store.close();
  return { chunks: chunks.map((c) => (c.to === undefined ? c : store.part(c.from, c.to))), scratch: store.name, bytes, plain: total };
}

// ---- the browser's H.265 encoder ---------------------------------------------------------------------------------------------------------------

const AUD = new Uint8Array([0, 0, 0, 1, 0x46, 0x01, 0x50]);  // an H.265 access unit delimiter

// (The encoder's own rate control, not its constant quantiser: pgr3-nx-installer measured twice the bytes for the same quality with that.)
export const hevcConfig = (width, height, kbps, fps) => ({
  codec: 'hvc1.1.6.L120.B0',  // Main, level 4
  width, height, bitrate: Math.round(kbps * 1000), bitrateMode: 'variable', framerate: Math.round(fps), hardwareAcceleration: 'prefer-hardware', latencyMode: 'quality',
  hevc: { format: 'annexb' },
});

export async function canEncodeHevc() {
  if (typeof VideoEncoder === 'undefined') return false;
  try {
    return !!(await VideoEncoder.isConfigSupported(hevcConfig(1280, 720, 6000, 30))).supported;
  } catch {
    return false;
  }
}

const nalTypes = (d) => {
  const out = [];
  for (let p = 0; p + 3 < d.length; p++) if (d[p] === 0 && d[p + 1] === 0 && d[p + 2] === 1) { out.push((d[p + 3] >> 1) & 0x3f); p += 3; }
  return out;
};

// The encoder as convertMovie takes it, on WebCodecs. Every 30th picture is decoded again and compared where the browser can do that (psnr { mean, min }, else null).
// Frames and encoders are given back at once: they hold the graphics chip's memory, not JavaScript's, and nothing else would.
export function openEncoder({ every = 30 } = {}) {
  return async ({ width, height, fps, kbps, gop, keep }) => {
    const config = hevcConfig(width, height, kbps, fps);
    if (!(await VideoEncoder.isConfigSupported(config)).supported) throw Object.assign(new Error(`this browser has no H.265 encoder for ${width}x${height}`), { encoder: true });
    const frames = [], kept = new Map(), values = [], waiting = [];
    let failure = null, unmeasured = false, shown = 0, decoder = null;
    const decoding = { codec: config.codec, codedWidth: width, codedHeight: height };
    if (typeof VideoDecoder !== 'undefined' && (await VideoDecoder.isConfigSupported(decoding).catch(() => ({}))).supported) {
      decoder = new VideoDecoder({
        output: (frame) => {
          const i = Math.round(frame.timestamp * fps / 1e6), picture = kept.get(i);
          kept.delete(i);
          if (!picture) return frame.close();
          waiting.push(luma(frame, width, height).then((y) => { let e = 0; for (let k = 0; k < y.length; k++) { const x = y[k] - picture[k]; e += x * x; }
            values.push(e ? 10 * Math.log10(65025 * y.length / e) : 99); giveBack(y); giveBack(picture); }).catch(() => { unmeasured = true; }).finally(() => frame.close()));
        },
        error: () => { unmeasured = true; },
      });
      decoder.configure(decoding);
    }
    const encoder = new VideoEncoder({
      output: (chunk) => {
        let data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        if (decoder && !unmeasured) decoder.decode(new EncodedVideoChunk({ type: chunk.type, timestamp: chunk.timestamp, data }));
        const types = nalTypes(data.subarray(0, 256));
        if (types[0] !== 35) {
          const whole = new Uint8Array(AUD.length + data.length);
          whole.set(AUD);
          whole.set(data, AUD.length);
          data = whole;
        }
        try {
          frames.push({ ...keep(data), key: chunk.type === 'key', timestamp: chunk.timestamp, types: chunk.type === 'key' ? types : null });
        } catch (e) { failure ??= e; }
      },
      error: (e) => { failure = e; },
    });
    encoder.configure(config);
    const check = () => { if (failure) throw Object.assign(new Error(failure.scratch ? failure.message : `the H.265 encoder stopped: ${failure.message || failure}`), { encoder: true }); };
    return {
      async add(yuv) {
        check();
        if (decoder && !unmeasured && shown % every === 0) kept.set(shown, yuv.slice(0, width * height));
        const frame = new VideoFrame(yuv, { format: 'I420', codedWidth: width, codedHeight: height, timestamp: Math.round(shown * 1e6 / fps), duration: Math.round(1e6 / fps) });
        try { encoder.encode(frame, { keyFrame: shown % gop === 0 }); } finally { frame.close(); }
        shown++;
        while (!failure && (encoder.encodeQueueSize > 8 || (decoder && !unmeasured && decoder.decodeQueueSize > 8))) await new Promise((r) => setTimeout(r, 1));
      },
      async finish() {
        await encoder.flush().catch((e) => { failure ??= e; });
        check();
        if (decoder && !unmeasured) await decoder.flush().catch(() => { unmeasured = true; });
        await Promise.all(waiting);
        for (let i = 1; i < frames.length; i++) if (frames[i].timestamp <= frames[i - 1].timestamp) throw Object.assign(new Error('the encoder changed the pictures\' order'), { encoder: true });
        // The Switch starts at any keyframe (every 120 pictures): each needs its parameter sets.
        if (frames.some((f) => f.key && ![32, 33, 34].every((t) => f.types.includes(t)))) throw Object.assign(new Error('a keyframe without its parameter sets'), { encoder: true });
        if (frames.some((f, i) => i % gop === 0 && !f.key)) throw Object.assign(new Error('the encoder left out a keyframe'), { encoder: true });
        const good = decoder && !unmeasured && values.length;
        return { frames, psnr: good ? { mean: values.reduce((a, b) => a + b, 0) / values.length, min: Math.min(...values), pictures: values.length } : null };
      },
      close() {
        for (const c of [encoder, decoder]) if (c && c.state !== 'closed') c.close();
      },
    };
  };
}

async function luma(frame, width, height) {
  const size = frame.allocationSize(), all = new Uint8Array(size), [y] = await frame.copyTo(all);
  if (y.stride === width) return all.subarray(y.offset, y.offset + width * height);
  const out = new Uint8Array(width * height);
  for (let r = 0; r < height; r++) out.set(all.subarray(y.offset + r * y.stride, y.offset + r * y.stride + width), r * width);
  return out;
}
