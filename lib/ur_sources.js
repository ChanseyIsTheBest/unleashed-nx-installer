// unleashed-nx-installer: finds the game, its title update and the six packs in whatever the player chooses, as the port's own installer takes them
// (UnleashedRecomp/install/installer.cpp): a folder with the files in it (told by default.xex, default.xexp or DLC.xml, at any depth), a disc image
// (.iso), or Xbox 360 packages (lib/ur_xcontent.js). A part's files are { path, size, pieces: [{ file, offset, length }] } with `file` a File, or in the tests
// anything with slice(from, to).arrayBuffer().
import { listXiso } from './xiso.js';
import { openPackage } from './ur_xcontent.js';

export const readerOf = (file) => async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());

// The bytes [offset, offset + length) of a part's file.
export async function readPieces({ pieces }, offset, length) {
  const out = [];
  let at = 0;
  for (const p of pieces) {
    const from = Math.max(offset, at), to = Math.min(offset + length, at + p.length);
    if (from < to) out.push(new Uint8Array(await p.file.slice(p.offset + from - at, p.offset + to - at).arrayBuffer()));
    at += p.length;
    if (at >= offset + length) break;
  }
  if (out.length === 1) return out[0];
  const whole = new Uint8Array(out.reduce((n, b) => n + b.length, 0));
  let n = 0;
  for (const b of out) { whole.set(b, n); n += b.length; giveBack(b); }
  return whole;
}

// Gives a big buffer's memory back now, not when JavaScript next tidies up: files are read at a gigabyte a second and more, and what is no longer used came to 1.5 GB.
// Nothing may look at the bytes afterwards.
export const giveBack = (bytes) => { try { bytes.buffer.transfer?.(0); } catch { /* it stays until then */ } };

const whole = (path, file) => ({ path, size: file.size, pieces: file.size ? [{ file, offset: 0, length: file.size }] : [] });
const base = (path) => path.slice(path.lastIndexOf('/') + 1);
const folderOf = (path) => path.slice(0, path.lastIndexOf('/') + 1);

// The part (release/files.json) that a set of files is, or null. files: Map of lower case path -> file.
async function partOf(files, marker, tables) {
  if (marker !== 'dlc.xml') {
    const table = tables.find((t) => t.marker === marker);
    // (patched/default.xex stands alone in the folder that the port made: not the game.)
    return marker === 'default.xex' && !files.has('shader.ar') && !files.has('shader.arl') ? null : table;
  }
  const xml = new TextDecoder('latin1').decode(await readPieces(files.get('dlc.xml'), 0, 1 << 16));
  const type = /<Type>(\d+)<\/Type>/.exec(xml)?.[1];
  const table = tables.find((t) => t.type !== null && String(t.type) === type);
  if (!table) throw new Error('its DLC.xml names no pack this port knows');
  return table;
}

// list: [{ path, file }]. Returns { parts: Map(id -> { table, from, files }), notes: [text] }: `notes` says what was looked at and not used, and why.
export async function findParts(list, tables) {
  const parts = new Map(), notes = [], taken = new Set();
  const add = async (files, marker, from) => {
    const table = await partOf(files, marker, tables);
    if (!table) return false;
    if (parts.has(table.id)) notes.push(`${from}: ${table.title} is there twice; ${parts.get(table.id).from} is used.`);
    else parts.set(table.id, { table, from, files });
    return true;
  };
  const markers = ['default.xex', 'default.xexp', 'dlc.xml'];

  // Folders. (A chosen folder can hold several: an installed "UnleashedRecomp" has them all.)
  const byFolder = new Map();
  for (const e of list) {
    const name = base(e.path).toLowerCase();
    if (markers.includes(name)) byFolder.set(folderOf(e.path) + '\0' + name, { root: folderOf(e.path), marker: name });
  }
  for (const { root, marker } of byFolder.values()) {
    const files = new Map();
    for (const e of list) {
      if (!e.path.startsWith(root)) continue;
      files.set(e.path.slice(root.length).toLowerCase(), whole(e.path.slice(root.length), e.file));
    }
    try {
      if (await add(files, marker, root.replace(/\/$/, '') || 'the folder')) for (const e of list) if (e.path.startsWith(root)) taken.add(e);
    } catch (error) {
      notes.push(`${root || 'the folder'}: ${error.message}`);
    }
  }

  // Disc images and packages.
  for (const e of list) {
    if (taken.has(e) || e.file.size < 0x1000) continue;
    const read = readerOf(e.file), files = new Map();
    try {
      if (/\.iso$/i.test(e.path)) {
        const inside = await listXiso(read, e.file.size);
        if (!inside) throw new Error('this is not an Xbox 360 disc image');
        for (const f of inside) files.set(f.path.toLowerCase(), { path: f.path, size: f.size, pieces: f.size ? [{ file: e.file, offset: f.offset, length: f.size }] : [] });
      } else {
        let data = [];
        const pack = await openPackage(read, e.file.size, async () => {
          data = list.filter((x) => folderOf(x.path) === `${e.path}.data/`).sort((a, b) => (a.path < b.path ? -1 : 1)).map((x) => x.file);
          return data.map((file) => ({ read: readerOf(file), size: file.size }));
        });
        if (!pack) continue;
        const from = pack.type === 'svod' ? data : [e.file];
        for (const f of pack.files) files.set(f.path.toLowerCase(), { path: f.path, size: f.size, pieces: f.pieces.map((p) => ({ file: from[p.part], offset: p.offset, length: p.length })) });
      }
      const marker = markers.find((m) => files.has(m));
      if (!marker || !await add(files, marker, e.path)) throw new Error('nothing of Sonic Unleashed is in it');
    } catch (error) {
      notes.push(`${e.path}: ${error.message}`);
    }
  }
  return { parts, notes };
}

// What is missing in a part, by name: [path]. (The port's installer asks for every file of its table.)
export const missingFiles = ({ table, files }) => table.files.filter(([path]) => !files.has(path.toLowerCase())).map(([path]) => path);

// The files of a part to check and copy, in the port's own order: { path (as the table spells it), size, hashes, pieces }, its marker last, as the port
// tells by that one whether a part is there.
export function partFiles({ table, files }) {
  const list = table.files.filter(([path]) => files.has(path.toLowerCase()))
    .map(([path, ...hashes]) => ({ part: table.id, path, hashes, size: files.get(path.toLowerCase()).size, pieces: files.get(path.toLowerCase()).pieces }));
  return [...list.filter((f) => f.path !== table.marker), ...list.filter((f) => f.path === table.marker)];
}
