// The files of a package or a disc image as the page reads them: one line a file, "size XXH3 path" (packages.sh compares it with the port's own readers).
import fs from 'node:fs';
import path from 'node:path';
import { openPackage } from '../../lib/ur_xcontent.js';
import { listXiso } from '../../lib/xiso.js';
import { fileOnDisk, fileTools } from './node_tools.mjs';
import { readPieces } from '../../lib/ur_sources.js';

const from = process.argv[2], file = fileOnDisk(from), tools = await fileTools();
const readerOf = (f) => async (offset, length) => new Uint8Array(await f.slice(offset, offset + length).arrayBuffer());
let files;
if (/\.iso$/.test(from)) {
  files = (await listXiso(readerOf(file), file.size)).map((f) => ({ ...f, pieces: [{ file, offset: f.offset, length: f.size }] }));
} else {
  let data = [];
  const pack = await openPackage(readerOf(file), file.size, async () => {
    data = fs.readdirSync(from + '.data').sort().map((n) => fileOnDisk(path.join(from + '.data', n)));
    return data.map((f) => ({ read: readerOf(f), size: f.size }));
  });
  files = pack.files.map((f) => ({ ...f, pieces: f.pieces.map((p) => ({ ...p, file: pack.type === 'svod' ? data[p.part] : file })) }));
}
for (const f of files) console.log(f.size, tools.hash([await readPieces(f, 0, f.size)]), f.path);
