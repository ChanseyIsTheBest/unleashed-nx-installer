// unleashed-nx-installer: what the file workers do (ur_file_worker.js on the page, test/unleashed/file_worker_node.mjs in Node): one of the game's files read, its
// check sum taken on the way, and a smaller one made from it. A job's `file` is { size, pieces } as lib/ur_sources.js has them.
//   { op: 'hash', file }    -> { hash }
//   { op: 'sound', file }   -> { hash, chunks | null, about }     NAME.adxo (lib/ur_sound.js); null: there is nothing in it to make smaller
//   { op: 'movie', file }   -> { hash, chunks, scratch, about }   NAME.hevc.lz4b (lib/ur_movie.js); a chunk may be a part of the file `scratch` (lib/ur_scratch.js),
//                                                                 which whoever asked drops when it is written
//   { op: 'zeros', file }   -> { hash, chunks, about }            NAME.lz4b (lib/ur_blocks.js)
//   { op: 'start', xex, xexp, ar } (files) -> { patched, unpacked }, or { wrong: which }: the patched program, and shader.ar unpacked; `hashes` of each are looked at
//   { op: 'canMovie' }      -> { can }
// `refused` in an answer: the file is right, but making the smaller one failed, and why (the encoder stopped, for one): the install ends there, it has no originals to
// fall back to. `error`: the file could not be read. `worn`: a new worker should go on (after each movie, and when the memory has grown a lot: lib/ur_plan.js).
import { BlockWriter, zxcTool } from './ur_blocks.js';
import { filesTool } from './ur_files.js';
import { WORN_BYTES } from './ur_plan.js';
import { giveBack, readPieces } from './ur_sources.js';

const PIECE = 8 << 20, BLOCK = 512 * 1024;
const quiet = () => ({ print: () => {}, printErr: () => {} });

// load: { factory(name) -> Promise<an Emscripten module's factory>, encoder: { can(), open() }, store (lib/ur_scratch.js, openStore), heap() -> bytes, revive(file) (tests) }
export function fileWorker(load) {
  const kept = {};
  const once = (name, make) => (kept[name] ??= make());
  const module = (name) => once(name, async () => (await load.factory(name))(quiet()));
  // (One of each for the worker's whole life: they keep the memory they work in.)
  const hashing = () => once('hashing', async () => filesTool(await module('unleashed_files.mjs')));
  const packing = () => once('packing', async () => zxcTool(await module('zxc.mjs')));
  const readerOf = (file) => {
    const pieces = load.revive ? file.pieces.map((p) => ({ ...p, file: load.revive(p.file) })) : file.pieces;
    return (offset, length) => readPieces({ pieces }, offset, length);
  };
  const jobs = {
    async hash({ file }) {
      const read = readerOf(file), h = (await hashing()).hasher();
      for (let at = 0; at < file.size; at += PIECE) { const bytes = await read(at, Math.min(PIECE, file.size - at)); h.add(bytes); giveBack(bytes); }
      return { hash: h.end() };
    },
    async sound({ file }) {
      const bytes = await readerOf(file)(0, file.size), hash = (await hashing()).hash([bytes]);
      if (!file.hashes.includes(hash)) return { hash };
      const { makeSound } = await import('./ur_sound.js');
      try {
        const made = makeSound(await module('unleashed_sound.mjs'), bytes, { taken: () => giveBack(bytes) });
        return { hash, chunks: made ? [made.bytes] : null, about: made && { sounds: made.sounds, seconds: made.seconds } };
      } catch (e) {
        return { hash, chunks: null, refused: e.message };
      }
    },
    async movie({ file }) {
      const { convertMovie } = await import('./ur_movie.js'), { movieSound } = await import('./ur_sound.js');
      const files = await hashing(), read = readerOf(file);
      let hash = null;
      try {
        const tools = { mpeg1: await module('mpeg1.mjs'), lz4: await module('lz4.mjs'), zxc: await packing(), encoder: load.encoder.open(), store: load.store,
          sound: async () => movieSound(await (await load.factory('unleashed_sound.mjs'))(quiet())) };  // (one for the movie alone: its memory goes with it)
        const made = await convertMovie({ size: file.size, read }, tools, { hasher: () => { const h = files.hasher(); return { add: h.add, end: () => (hash = h.end()) }; } });
        const { chunks, scratch, ...about } = made;
        return { hash: made.hash, chunks, scratch, about, worn: true };
      } catch (e) {
        hash ??= (await jobs.hash({ file })).hash;
        return { hash, chunks: null, refused: e.message, worn: true };
      }
    },
    async zeros({ file }) {
      const read = readerOf(file), h = (await hashing()).hasher(), chunks = [];
      const out = new BlockWriter(file.size, BLOCK, await packing(), (bytes) => chunks.push(bytes));
      for (let at = 0; at < file.size; at += PIECE) {
        const bytes = await read(at, Math.min(PIECE, file.size - at));
        h.add(bytes);
        out.write(bytes);
        giveBack(bytes);
      }
      out.finish();
      return { hash: h.end(), chunks, about: {} };
    },
    // (In a worker that ends afterwards, as the work takes some 150 MB.)
    async start(files) {
      const tool = await hashing(), bytes = {};
      for (const [name, file] of Object.entries(files)) {
        bytes[name] = await readerOf(file)(0, file.size);
        if (!file.hashes.includes(tool.hash([bytes[name]]))) return { wrong: name, worn: true };
      }
      return { patched: tool.patch(bytes.xex, bytes.xexp), unpacked: tool.unpack(bytes.ar), xex: bytes.xex, worn: true };
    },
    canMovie: async () => ({ can: await load.encoder.can() }),
  };
  // One job after the other: a module keeps one check sum, one decoder, one file at a time, and a job waits for the disk in between.
  let turn = Promise.resolve();
  return ({ id, op, ...job }) => (turn = turn.then(async () => {
    try {
      return { id, worn: load.heap?.() > WORN_BYTES / 2, ...await jobs[op](job) };
    } catch (e) {
      return { id, error: e.message || String(e) };
    }
  }));
}

// The buffers of an answer, to hand over in place of a copy.
export const buffersOf = (answer) => [...new Set([...(answer.chunks ?? []), answer.patched, answer.unpacked, answer.xex].map((c) => c?.buffer).filter(Boolean))];
