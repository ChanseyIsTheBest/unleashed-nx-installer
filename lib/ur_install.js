// unleashed-nx-installer: from the player's files (lib/ur_sources.js) to the folder on the SD card. Two steps: checkParts reads every file and compares its check sum
// with the port's own list; install writes, and compares again what it reads. The same code on the page (worker.js) and in Node (test/unleashed/install_node.mjs).
import { giveBack, readPieces } from './ur_sources.js';
import { explain } from './ur_target.js';
import { LEVELS, makeShaderFile } from './ur_shaders.js';

export const MARK = 'INSTALL-NOT-FINISHED.txt', SHADERS = 'unleashed_shaders.bin', PROGRAM = 'UnleashedRecomp.nro', PATCHED = 'patched/default.xex';
const MARK_TEXT = 'The web installer has not finished this folder: files are missing.\r\nOpen the installer again and choose the same folder: the copied files that are right are kept.\r\n' +
  'The installer removes this file when it is done.\r\n';
const PIECE = 8 << 20;

// What a file is made into: the job of lib/ur_convert.js, and what its name gets. The result has the smaller file or the original, never both. The archives stay as
// they are, and so does a sound file without any ADX in it (150 of the 365).
export function kindOf(path) {
  if (/\.sfd$/i.test(path)) return { kind: 'movies', op: 'movie', suffix: '.hevc.lz4b' };
  if (/\.(csb|cpk)$/i.test(path)) return { kind: 'sounds', op: 'sound', suffix: '.adxo' };
  if (/\.dmy$/i.test(path)) return { kind: 'zeros', op: 'zeros', suffix: '.lz4b' };
  return null;
}
// The same with the player's choice: options.movies 'keep' copies the movies as they are (the game plays them itself when no smaller one is there).
export const workOf = (path, options) => { const k = kindOf(path); return k?.op === 'movie' && options.movies === 'keep' ? null : k; };
// What the three kinds came to in a complete run of the page, for the estimate before the start. (The movies: that run's pictures, and the sound as Opus since.)
export const SHARE = { movies: 900 / 2366.5, sounds: 283.6 / 896.4, zeros: 0.0002 };
export const SHADER_BYTES = { normal: 31e6, more: 32e6, most: 76e6 };

// files: every file of the chosen parts; options as install's. { before, after }
export function estimate(files, options, program = 0) {
  let before = 0, after = SHADER_BYTES[options.level] + 22e6 + program;
  for (const f of files) {
    before += f.size;
    after += f.size * (SHARE[workOf(f.path, options)?.kind] ?? 1);
  }
  return { before, after };
}

// A promise that ends with the signal.
const orAborted = (promise, signal) => new Promise((resolve, reject) => {
  const stop = () => reject(signal.reason);
  if (signal.aborted) return stop();
  signal.addEventListener('abort', stop, { once: true });
  promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
});

async function lanes(count, items, run) {
  let next = 0, failed = false;
  await Promise.all(Array.from({ length: Math.min(count, items.length) }, async () => {
    while (!failed && next < items.length) try { await run(items[next++]); } catch (e) { failed = true; throw e; }
  }));
}

const jobFile = ({ size, pieces, hashes }) => ({ size, pieces, hashes });
export const nameOf = (parts, file) => `${parts.find((p) => p.table.id === file.part).table.folder}/${file.path}`;

// parts: [{ table, files (lib/ur_sources.js, partFiles) }]; pool: of lib/ur_convert.js workers. Returns [{ part, path, what }]: the files that are not the right ones.
export async function checkParts({ parts, pool, signal, progress = () => {} }) {
  const files = parts.flatMap((p) => p.files), total = files.reduce((n, f) => n + f.size, 0) || 1, bad = [];
  let done = 0;
  // (Big files one after the other: a disc or a hard drive is slow at two places at once. The small ones side by side.)
  const check = async (f) => {
    signal.throwIfAborted();
    const { hash, error } = await orAborted(pool.run({ op: 'hash', file: jobFile(f) }), signal);
    if (error) bad.push({ part: f.part, path: f.path, what: 'cannot be read' });
    else if (!f.hashes.includes(hash)) bad.push({ part: f.part, path: f.path, what: 'is not the right file, or is damaged' });
    progress((done += f.size) / total);
  };
  await Promise.all([lanes(1, files.filter((f) => f.size > PIECE), check), lanes(pool.size, files.filter((f) => f.size <= PIECE), check)]);
  return bad;
}

// options: { level (LEVELS), movies ('small', or 'keep': the originals) }
// target: lib/ur_target.js; release: { manifest, recorded, lean, program (bytes or null) }; tools: lib/ur_shaders.js's, files and small (lib/ur_files.js, two of them: one adds up a big file
// piece by piece while the other takes small ones), drop(name) (lib/ur_scratch.js, dropScratch)
// pools: { files: a running pool, shaders: start(n), plan (lib/ur_plan.js) }
// Returns { before, after, made: { kind: { files, before, after } }, left: [path], leftBytes, kept, originals: { files, bytes, replaced } (movies copied as they are), shaders: { shaders, variants, failed } }. left: originals of the files
// that are made smaller, there from an earlier time: the player's own files, so they are named and not deleted.
export async function install({ parts, options, target, release, tools, pools, signal: outer, progress = () => {}, log = () => {}, makeShaders = makeShaderFile }) {
  // A failure anywhere stops the rest at its next step.
  const stop = new AbortController(), { signal } = stop;
  if (outer.aborted) stop.abort(outer.reason);
  outer.addEventListener('abort', () => stop.abort(outer.reason), { once: true });
  const both = async (work) => { try { return await work; } catch (e) { stop.abort(e); throw e; } };

  const files = parts.flatMap((p) => p.files), place = (f) => nameOf(parts, f);
  const result = { before: files.reduce((n, f) => n + f.size, 0), after: 0, made: {}, left: [], leftBytes: 0, kept: 0, originals: { files: 0, bytes: 0, replaced: 0 }, shaders: null };

  // One file at a time goes out: a zip has no other way, and a card is not faster with two.
  // (A chunk may be a part of a file on the disk, lib/ur_scratch.js: a movie's pictures. Read piece by piece.)
  const pieces = async function* (chunks) {
    for await (const c of chunks) {
      if (c instanceof Uint8Array) yield c;
      else for (let at = 0; at < c.size; at += PIECE) { const bytes = new Uint8Array(await c.slice(at, at + PIECE).arrayBuffer()); yield bytes; giveBack(bytes); }
    }
  };
  let queue = Promise.resolve();
  const put = (path, chunks) => {
    const mine = queue.then(async () => {
      signal.throwIfAborted();
      let bytes = 0;
      await target.put(path, (async function* counted() { for await (const c of pieces(chunks)) { signal.throwIfAborted(); bytes += c.length; yield c; } })());
      result.after += bytes;
    }).catch((e) => { throw signal.aborted || e.game ? e : new Error(explain(e, path)); });
    queue = mine.catch(() => {});
    return mine;
  };
  const wrong = (f) => Object.assign(new Error(`${place(f)} is not the right file, or it is damaged or changed while the installer was reading it. Nothing was written for it.`), { game: true });
  const find = (part, path) => {
    const f = parts.find((p) => p.table.id === part)?.files.find((x) => x.path === path);
    if (!f) throw Object.assign(new Error(`${part}/${path} is missing`), { game: true });
    return f;
  };

  if (target.kind === 'folder') await put(MARK, [new TextEncoder().encode(MARK_TEXT)]);

  // The patched program, and what the shaders are made from.
  const first = { xex: find('game', 'default.xex'), xexp: find('update', 'default.xexp'), ar: find('game', 'shader.ar') };
  const begun = await orAborted(pools.files.run({ op: 'start', ...Object.fromEntries(Object.entries(first).map(([k, f]) => [k, jobFile(f)])) }), signal);
  if (begun.error) throw new Error(explain({ message: begun.error }, 'default.xex, default.xexp or shader.ar'));
  if (begun.wrong) throw wrong(first[begun.wrong]);
  const { patched } = begun, sources = { 'default.xex': begun.xex, 'default_patched.xex': patched, 'shader_decompressed.ar': begun.unpacked };
  delete begun.xex;

  // The files, with weights for the bar: a movie takes as long as several times its size in copying.
  const jobOf = (f) => workOf(f.path, options);
  const weight = (f) => f.size * (jobOf(f)?.op === 'movie' ? 8 : jobOf(f)?.op === 'sound' ? 4 : 1), total = files.reduce((n, f) => n + weight(f), 0) || 1;
  let done = 0;
  // (A small file, and most are: read whole, several at once, with a check sum that no other one can come between.)
  const copySmall = async (f) => {
    const path = place(f), there = target.read && await target.read(path), right = (bytes) => f.hashes.includes(tools.small.hash([bytes]));
    if (there?.size === f.size) {
      const old = new Uint8Array(await there.slice(0, f.size).arrayBuffer()), good = right(old);
      giveBack(old);
      if (good) { result.kept++; result.after += f.size; return; }
    }
    const bytes = await readPieces(f, 0, f.size).catch((e) => { throw Object.assign(new Error(explain(e, path)), { game: true }); });
    signal.throwIfAborted();
    if (!right(bytes)) throw wrong(f);
    await put(path, [bytes]);
    giveBack(bytes);
  };
  const copyNow = async (f) => {
    const path = place(f), there = target.read && await target.read(path);
    if (there?.size === f.size) {
      const h = tools.files.hasher();
      for (let at = 0; at < f.size; at += PIECE) { signal.throwIfAborted(); const old = new Uint8Array(await there.slice(at, at + PIECE).arrayBuffer()); h.add(old); giveBack(old); }
      if (f.hashes.includes(h.end())) { result.kept++; result.after += f.size; return; }
    }
    await put(path, (async function* read() {
      const h = tools.files.hasher();
      let before = null;  // The last piece goes out only when the check sum is right: a wrong file is never finished.
      for (let at = 0; at < f.size; at += PIECE) {
        const bytes = await readPieces(f, at, Math.min(PIECE, f.size - at)).catch((e) => { throw Object.assign(new Error(explain(e, path)), { game: true }); });
        h.add(bytes);
        if (before) { yield before; giveBack(before); }
        before = bytes;
      }
      if (!f.hashes.includes(h.end())) throw wrong(f);
      if (before) { yield before; giveBack(before); }
    })());
  };
  // (tools.files takes one check sum at a time: one file is copied after the other, whoever asks.)
  let turn = Promise.resolve();
  const copy = (f) => { if (f.size <= PIECE) return copySmall(f); const mine = turn.then(() => copyNow(f)); turn = mine.catch(() => {}); return mine; };
  const convert = async (f) => {
    const k = jobOf(f), path = place(f);
    signal.throwIfAborted();
    const make = async () => {
      const answer = await orAborted(pools.files.run({ op: k.op, file: jobFile(f) }), signal);
      if (answer.error) throw new Error(explain({ message: answer.error }, path));
      if (!f.hashes.includes(answer.hash)) throw wrong(f);
      return answer;
    };
    let answer = await make();
    // (An encoder in hardware can stop for a reason that is gone a moment later: a movie gets a second try.)
    if (answer.refused && k.op === 'movie') { log(`${path}: ${answer.refused}. Once more.`); answer = await make(); }
    // Without the smaller file the game would miss one, and the page says that no original is there: the run ends here.
    if (answer.refused) throw Object.assign(new Error(`${path} could not be converted: ${answer.refused}.`), { game: true });
    if (!answer.chunks) return copy(f);
    const bytes = answer.chunks.reduce((n, c) => n + (c.length ?? c.size), 0), sum = (result.made[k.kind] ??= { files: 0, before: 0, after: 0 });
    try { await put(path + k.suffix, answer.chunks); } finally { if (answer.scratch) await tools.drop(answer.scratch); }
    for (const c of answer.chunks) if (c instanceof Uint8Array) giveBack(c);
    sum.files++; sum.before += f.size; sum.after += bytes;
    if (k.op === 'movie') log(`${path}: ${(f.size / 1e6).toFixed(1)} -> ${(bytes / 1e6).toFixed(1)} MB` + (answer.about.sound ? `, its sound ${(answer.about.sound.bytes / 1e6).toFixed(1)} MB` : '') + (answer.about.psnr ? `, ${answer.about.psnr.mean.toFixed(1)} dB on average, ${answer.about.psnr.min.toFixed(1)} at worst` : ''));
    const there = target.read && await target.read(path);
    if (there) { result.left.push(path); result.leftBytes += there.size; }
  };
  // An original movie that is to stay: a smaller one that this installer made at an earlier time goes, or the game would go on playing that.
  const copyKept = async (f) => {
    await copy(f);
    const k = kindOf(f.path);
    if (!k) return;
    result.originals.files++; result.originals.bytes += f.size;
    const old = place(f) + k.suffix;
    if (target.read && await target.read(old)) { await target.remove(old); result.originals.replaced++; }
  };
  const run = (work) => async (f) => { await work(f); progress('files', (done += weight(f)) / total); };
  const marks = files.filter((f) => f.path === parts.find((p) => p.table.id === f.part).table.marker), rest = files.filter((f) => !marks.includes(f));
  const of = (op) => rest.filter((f) => jobOf(f)?.op === op);
  const shaders = both(makeShaders({ files: sources, start: pools.shaders, tools,
    // (One of the translating workers holds as much as two movies: README.md, "Memory".)
    workers: { ...pools.plan, translate: of('movie').length ? 1 : pools.plan.translate }, release, signal, level: LEVELS[options.level], log, progress }));
  const copies = both(Promise.all([
    lanes(4, rest.filter((f) => !jobOf(f)), run(copyKept)),
    lanes(1, of('zeros'), run(convert)),
    lanes(Math.max(1, pools.files.size - (of('movie').length ? pools.plan.movies : 0)), of('sound'), run(convert)),
    lanes(pools.plan.movies, of('movie'), run(convert)),
  ]));
  // (On a failure the file that is being written is taken away first: whoever called may end this worker at once.)
  const [made] = await Promise.all([shaders, copies]).catch(async (e) => {
    await Promise.race([queue, new Promise((r) => { setTimeout(r, 10000); })]);
    throw e;
  });
  result.shaders = { shaders: made.shaders, variants: made.variants, failed: made.failed };

  // Last what tells that the rest is there.
  for (const f of marks) await run(copy)(f);
  await put(PATCHED, [patched]);
  await put(SHADERS, [made.file]);
  if (release.program) await put(PROGRAM, [release.program]);
  if (target.kind === 'folder') {
    await target.remove(MARK);
    result.after -= MARK_TEXT.length;
  }
  await target.finish?.();
  return result;
}
