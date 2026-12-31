// unleashed-nx-installer: the files of an Xbox 360 package (LIVE, PIRS or CON), as the port's own installer reads them
// (UnleashedRecomp/install/xcontent_file_system.cpp, from Xenia's xcontent_container_device; BSD): title update and packs are STFS (all in one
// file), a game bought in the store is SVOD (the package and a folder of the same name with ".data" at its end). Nothing is read but tables: every
// file comes as pieces { file, offset, length } of the package, so a pack of 300 MB costs nothing until it is copied.
//   openPackage(read, size, data)  read(offset, length) -> Promise<Uint8Array>; data() -> Promise<[{ read, size }]> the ".data" folder's files by name
//   -> null (not a package), or { type: 'stfs' | 'svod', files: [{ path, size, pieces: [{ part, offset, length }] }] }: part 0 is the package (STFS) or the
//      folder's first file (SVOD)
const BLOCK = 0x1000;
const LEVELS = [170, 28900, 4913000];
const END = 0xffffff;

const latin1 = new TextDecoder('latin1');
const u24 = (d, o) => d[o] | (d[o + 1] << 8) | (d[o + 2] << 16);
const view = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);

export async function openPackage(read, size, data = async () => []) {
  if (size < 0x400) return null;
  const head = await read(0, 0x400);
  if (!['LIVE', 'PIRS', 'CON '].includes(latin1.decode(head.subarray(0, 4)))) return null;
  const v = view(head);
  const volume = v.getUint32(0x3a9);
  if (volume === 0) return { type: 'stfs', files: await stfs(read, size, head, v) };
  if (volume === 1) return { type: 'svod', files: await svod(await data(), head) };
  throw new Error('an Xbox 360 package of an unknown kind');
}

function push(pieces, part, offset, length) {
  const last = pieces[pieces.length - 1];
  if (last && last.part === part && last.offset + last.length === offset) last.length += length;
  else pieces.push({ part, offset, length });
}

async function stfs(read, size, head, v) {
  // 0x340 the header's size; 0x379 the volume: its length, version, flags, the file table's blocks and its first
  const base = Math.ceil(v.getUint32(0x340) / BLOCK) * BLOCK;
  if (head[0x379] !== 0x24) throw new Error('the package is damaged (its volume descriptor)');
  const copies = head[0x37b] & 1 ? 1 : 2;  // a package that can be written to has two of each hash table (the port's installer takes read-only ones)
  if (copies !== 1) throw new Error('the package is not a read-only one, as the store\'s are');
  const tableBlocks = v.getUint16(0x37c, true);
  const offsetOf = (n) => {
    let block = n;
    for (const level of LEVELS) {
      block += Math.floor((n + level) / level);
      if (n < level) break;
    }
    return base + block * BLOCK;
  };
  const tables = new Map();
  const next = async (n) => {
    const group = Math.floor(n / LEVELS[0]);
    if (!tables.has(group)) {
      let block = 0;
      if (n >= LEVELS[0]) block = group * (LEVELS[0] + 1) + Math.floor(n / LEVELS[1]) + 1 + (n >= LEVELS[1] ? 1 : 0);
      tables.set(group, await read(base + block * BLOCK, BLOCK));
    }
    const table = tables.get(group), at = (n % LEVELS[0]) * 24 + 20;
    if (table.length < BLOCK) throw new Error('the package is cut short');
    return view(table).getUint32(at) & END;
  };

  const folders = new Map([[0xffff, '']]), files = [];
  let block = u24(head, 0x37e), index = 0;
  for (let i = 0; i < tableBlocks && block !== END; i++) {
    const table = await read(offsetOf(block), BLOCK);
    if (table.length < BLOCK) throw new Error('the package is cut short');
    const t = view(table);
    for (let o = 0; o < BLOCK && table[o]; o += 64, index++) {
      const flags = table[o + 0x28];
      const path = (folders.get(t.getUint16(o + 0x32)) ?? '') + latin1.decode(table.subarray(o, o + (flags & 0x3f)));
      if (flags & 0x80) folders.set(index, path + '/');
      else files.push({ path, size: t.getUint32(o + 0x34), first: u24(table, o + 0x2f), blocks: u24(table, o + 0x2c), inOrder: !!(flags & 0x40) });
    }
    block = await next(block);
  }
  for (const f of files) {
    f.pieces = [];
    let left = f.size;
    for (let n = f.first; left > 0; n = await next(n)) {
      if (n === END) throw new Error(`the package is damaged (${f.path})`);
      const length = Math.min(BLOCK, left), at = offsetOf(n);
      if (at + length > size) throw new Error(`the package is cut short (${f.path})`);
      push(f.pieces, 0, at, length);
      left -= length;
    }
  }
  return files.map(({ path, size: n, pieces }) => ({ path, size: n, pieces }));
}

async function svod(parts, head) {
  if (!parts.length) throw new Error('its folder with the same name and ".data" at the end is missing: choose the folder that holds both');
  const magicAt = async (offset) => offset + 20 <= parts[0].size && latin1.decode(await parts[0].read(offset, 20)) === 'MICROSOFT*XBOX*MEDIA';
  const enhanced = !!(head[0x391] & 0x40);  // (features: bit 6)
  let single = 0, magic;
  if (enhanced && await magicAt(0x2000)) magic = 0x2000;
  else if (!enhanced && await magicAt(0x12000)) magic = 0x12000;
  else if (!enhanced && await magicAt(0xd000)) [magic, single] = [0xd000, 0xb000];
  else throw new Error('the package is damaged (no disc header in its data)');
  const start = u24(head, 0x395);
  // The place of a 2 KB block: hash tables of 4 KB stand between them.
  const place = (block) => {
    let n = block - start * 2 + (enhanced ? 2 : 0);
    const PER_FILE = 0x14388, MOST = 0xa290000;
    let part = Math.floor(n / PER_FILE);
    n %= PER_FILE;
    const level0 = Math.floor(n / 0x198) + 1, level1 = Math.floor(level0 / 0xa1c4) + 1;
    let offset = n * 0x800 + (level0 + level1) * 0x1000 + single;
    if (offset >= MOST) { offset = (offset % MOST) + 0x2000; part++; }
    return { part, offset };
  };
  const cache = new Map();
  const sector = async (block) => {
    if (!cache.has(block)) {
      const { part, offset } = place(block);
      if (!parts[part] || offset + 0x800 > parts[part].size) throw new Error('the package\'s data is cut short');
      cache.set(block, await parts[part].read(offset, 0x800));
    }
    return cache.get(block);
  };
  const files = [], root = view(await parts[0].read(magic + 0x14, 4)).getUint32(0, true);
  const stack = [['', root, 0]], seen = new Set();
  while (stack.length) {
    const [prefix, block, node] = stack.pop();
    const key = `${block}:${node}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const at = node * 4, d = await sector(block + (at >> 11)), o = at & 0x7ff;
    if (o + 14 > 0x800) throw new Error('the package is damaged (its file table)');
    const t = view(d), left = t.getUint16(o, true), right = t.getUint16(o + 2, true), first = t.getUint32(o + 4, true), length = t.getUint32(o + 8, true);
    const path = prefix + latin1.decode(d.subarray(o + 14, o + 14 + d[o + 13]));
    if (left) stack.push([prefix, block, left]);
    if (right) stack.push([prefix, block, right]);
    if (d[o + 12] & 0x10) {
      if (length) stack.push([path + '/', first, 0]);
      continue;
    }
    const pieces = [];
    for (let n = first, rest = length; rest > 0; n++, rest -= 0x800) {
      const { part, offset } = place(n), size = Math.min(0x800, rest);
      if (!parts[part] || offset + size > parts[part].size) throw new Error(`the package's data is cut short (${path})`);
      push(pieces, part, offset, size);
    }
    files.push({ path, size: length, pieces });
  }
  return files;
}
