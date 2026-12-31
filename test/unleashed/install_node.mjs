// The whole install in Node with a part of the game's files: lib/ur_sources.js, ur_install.js, ur_convert.js, ur_target.js. The H.265 encoder is ffmpeg, and the shader
// file is a given one (--shaders=, or a few bytes): test/unleashed/shader_file_node.mjs makes the real one.
//   node test/unleashed/install_node.mjs <game folder> <out folder> [--only=<regular expression of the files to take>] [--fail=<path>[*n]] [--full=<bytes>] [--damage=<path>]
//     [--stop=<ms>] [--shaders=<file>] [--packs=N] [--workers=N] [--movies=keep]
// --fail: converting this file fails (*1: the first time only). Afterwards no original of a converted kind may be in the folder, whatever happened.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { workerPool } from '../../lib/pool.js';
import { checkParts, estimate, install, MARK } from '../../lib/ur_install.js';
import { findParts, missingFiles, partFiles } from '../../lib/ur_sources.js';
import { folderTarget } from '../../lib/ur_target.js';
import { diskFolder } from './disk_folder.mjs';
import { fileTools, folderOnDisk, load, root } from './node_tools.mjs';

const [from, to] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const option = (name, value) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${value}`).slice(name.length + 3);
const tables = JSON.parse(new TextDecoder().decode(await load.readRelease('files.json')));
const only = new RegExp(option('only', '.'), 'i'), always = /^(default\.xex|default\.xexp|DLC\.xml|shader\.ar)$/;
for (const t of tables) t.files = t.files.filter(([p]) => always.test(p) || only.test(`${t.folder}/${p}`));
const list = folderOnDisk(from).map((e) => ({ path: e.path, file: Object.assign(e.file, { disk: path.join(from, e.path) }) }));
const { parts: found, notes } = await findParts(list, tables);
const parts = [...found.values()].slice(0, 2 + Number(option('packs', 6))).map((p) => ({ table: p.table, files: partFiles(p), missing: missingFiles(p) }));
console.log('parts:', parts.map((p) => `${p.table.id} ${p.files.length} files, ${p.missing.length} missing`).join('; '), notes.length ? notes : '');

const workers = await Promise.all(Array.from({ length: Number(option('workers', 4)) }, async () => {
  const w = new Worker(path.join(root, 'test', 'unleashed', 'file_worker_node.mjs'));
  await new Promise((resolve, reject) => { w.once('message', resolve); w.once('error', reject); });
  return { post: (m) => w.postMessage(m), onMessage: (f) => w.on('message', f) };
}));
// (A File cannot go to a thread of Node: its path does.)
const plain = workerPool(workers), files = { ...plain, run: async (m) => {
  // (A file goes to a worker as its path.)
  const answer = await plain.run(Object.fromEntries(Object.entries(m).map(([k, f]) => [k, f?.pieces ? { ...f, pieces: f.pieces.map((p) => ({ ...p, file: { disk: p.file.disk } })) } : f])));
  return m.op !== 'hash' && m.file?.pieces[0].file === failing && failures-- > 0 ? { ...answer, chunks: null, refused: 'the test says so' } : answer;
} };
const [failName, failTimes] = option('fail', '').split('*');
let failing = failName ? parts.flatMap((p) => p.files).find((x) => x.path === failName).pieces[0].file : null, failures = Number(failTimes ?? Infinity);
const damage = option('damage', '');
if (damage) {
  const f = parts.flatMap((p) => p.files).find((x) => x.path === damage), whole = f.pieces[0].file;
  const bad = path.join(path.dirname(to), 'damaged.bin'), bytes = fs.readFileSync(whole.disk);
  bytes[bytes.length >> 1] ^= 1;
  fs.writeFileSync(bad, bytes);
  f.pieces = [{ ...f.pieces[0], file: Object.assign((await import('./node_tools.mjs')).fileOnDisk(bad), { disk: bad }) }];
}
const stop = new AbortController(), t = Date.now();
if (option('stop', 0) > 0) setTimeout(() => stop.abort(new Error('stopped')), Number(option('stop', 0)));
const bad = process.argv.includes('--uncheck') ? [] : await checkParts({ parts, pool: files, signal: stop.signal }).catch((e) => [{ path: 'stopped', what: e.message }]);
console.log(`checked in ${((Date.now() - t) / 1000).toFixed(1)} s:`, bad.length ? bad : 'all right');
const options = { level: 'normal', movies: option('movies', 'small') };
const about = estimate(parts.flatMap((p) => p.files), options);
console.log(`expected: ${(about.before / 1e6).toFixed(1)} -> ${(about.after / 1e6).toFixed(1)} MB (shaders and the patched program counted as whole)`);
fs.mkdirSync(to, { recursive: true });
const shaders = option('shaders', ''), signal = stop.signal;
try {
  const r = await install({
    parts, options, target: folderTarget(diskFolder(to, { full: Number(option('full', Infinity)) })), release: { manifest: {}, program: new TextEncoder().encode('no program here') },
    tools: { files: await fileTools(), small: await fileTools(), drop: async () => {} }, pools: { files, shaders: null, plan: { movies: 1 } }, signal, log: (x) => console.log('  ' + x),
    makeShaders: async () => ({ file: shaders ? new Uint8Array(fs.readFileSync(shaders)) : new Uint8Array(100), shaders: 0, variants: 0, failed: [] }),
  });
  console.log(`installed in ${((Date.now() - t) / 1000).toFixed(1)} s: ${(r.before / 1e6).toFixed(1)} -> ${(r.after / 1e6).toFixed(1)} MB; kept ${r.kept}; originals from before ${r.left.length}, ${r.leftBytes} bytes`, JSON.stringify(r.made));
} catch (e) {
  console.log('ENDED WITH:', e.message);
}
const there = fs.readdirSync(to, { recursive: true }).map((f) => String(f).replaceAll('\\', '/')), has = new Set(there);
console.log(`in the folder: ${there.filter((f) => fs.statSync(path.join(to, f)).isFile()).length} files${there.some((f) => f.endsWith(MARK)) ? ', NOT FINISHED mark' : ''}; originals of movies or zeros: ${
  JSON.stringify(there.filter((f) => /\.(sfd|dmy)$/i.test(f)))}; originals beside their smaller file: ${JSON.stringify(there.filter((f) => ['.hevc.lz4b', '.adxo', '.lz4b'].some((s) => has.has(f + s))))}`);
process.exit(0);
