// The page's tools in Node: the same WebAssembly, Python and release files, read from the disk.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { workerPool } from '../../lib/pool.js';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const imp = (...f) => import(pathToFileURL(path.join(root, ...f)).href);
export const load = {
  factory: async (name) => (await imp('wasm', name)).default,
  python: async () => ({ loadPyodide: (await imp('vendor', 'pyodide', 'pyodide.mjs')).loadPyodide, index: path.join(root, 'vendor', 'pyodide') + path.sep }),
  readPy: async (n) => fs.readFileSync(path.join(root, 'py', n), 'utf8'),
  readRelease: async (n) => new Uint8Array(fs.readFileSync(path.join(root, 'release', n))),
};

export async function start(n) {
  const workers = await Promise.all(Array.from({ length: n }, async () => {
    const w = new Worker(path.join(root, 'test', 'unleashed', 'worker_node.mjs'));
    await new Promise((resolve, reject) => { w.once('message', resolve); w.once('error', reject); });
    w.on('error', (e) => { console.error('a worker died:', e); process.exit(3); });
    return { post: (m, x) => w.postMessage(m, x), onMessage: (f) => w.on('message', f), w };
  }));
  const pool = workerPool(workers);
  return { ...pool, stop: () => workers.forEach((x) => x.w.terminate()) };
}

export async function mainTools() {
  const quiet = () => ({ print: () => {}, printErr: () => {} });
  const { translator } = await imp('lib', 'ur_translate.js');
  return { translator: translator(await (await load.factory('unleashed_hlsl.mjs'))(quiet()), await load.readRelease('shader_common.h')) };
}

export async function fileTools() {
  const { filesTool } = await imp('lib', 'ur_files.js');
  return filesTool(await (await load.factory('unleashed_files.mjs'))({ print: () => {}, printErr: () => {} }));
}

// A file of the disk with a File's slice(): { size, slice(from, to) -> { arrayBuffer() } }.
export function fileOnDisk(full) {
  const { size } = fs.statSync(full);
  return {
    size,
    name: path.basename(full),
    slice: (from, to) => ({
      async arrayBuffer() {
        const length = Math.max(0, Math.min(to, size) - from), out = new Uint8Array(length), fd = fs.openSync(full, 'r');
        try { for (let n = 0; n < length;) n += fs.readSync(fd, out, n, length - n, from + n); } finally { fs.closeSync(fd); }
        return out.buffer;
      },
    }),
  };
}

// Every file below a folder as { path (with /), file }.
export function folderOnDisk(folder, below = '') {
  return fs.readdirSync(path.join(folder, below), { withFileTypes: true }).flatMap((e) => {
    const p = below ? `${below}/${e.name}` : e.name;
    return e.isDirectory() ? folderOnDisk(folder, p) : [{ path: p, file: fileOnDisk(path.join(folder, p)) }];
  });
}
