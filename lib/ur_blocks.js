// unleashed-nx-installer: a file as ZXC blocks (NAME.lz4b), as the port's tools/media/pack_files.cpp writes it (its PackBlocks) and its rex/filesystem/lz4_blocks.h
// reads it; from the base's container (lib/lz4b.js), here with a check sum for every block:
//   header, 32 bytes   "RXLZ4BLK", u32 2 (ZXC), u32 block size, u64 size, u32 blocks, u32 1 (with check sums)
//   the blocks         a block that does not shrink to 98 % is stored as it is
//   the index          u32 a block: its stored size; u32 a block: its CRC-32; u32 CRC-32 of the header and the index up to here
//   footer, 16 bytes   u64 the index's place, "RXLZ4END"
import { crc32Update } from './zip.js';

const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
export const crc32 = (bytes, before = 0) => crc32Update(before, bytes);

export class BlockWriter {
  // zxc(bytes, block) -> the block packed, or null when that is not smaller. sink(bytes): the file, piece by piece. same(from, length), when given: the next piece of
  // the file is the same as these bytes of what was written (a block that nobody tried to shrink), for a caller who has them already.
  constructor(size, block, zxc, sink, same = null) {
    this.size = size; this.block = block; this.zxc = zxc; this.sink = sink; this.same = same;
    this.taken = 0;
    this.count = Math.ceil(size / block);
    this.sizes = []; this.sums = [];
    this.head = new Uint8Array(32);
    this.head.set(ascii('RXLZ4BLK'));
    const v = new DataView(this.head.buffer);
    v.setUint32(8, 2, true);
    v.setUint32(12, block, true);
    v.setBigUint64(16, BigInt(size), true);
    v.setUint32(24, this.count, true);
    v.setUint32(28, 1, true);
    this.at = 32;
    this.part = new Uint8Array(block);
    this.filled = 0;
    sink(this.head);
  }

  // squeeze = false: these bytes are known not to shrink (H.265): a block made of nothing else is stored without a try.
  write(bytes, squeeze = true) {
    for (let at = 0; at < bytes.length;) {
      const n = Math.min(bytes.length - at, this.block - this.filled);
      this.part.set(bytes.subarray(at, at + n), this.filled);
      this.filled += n;
      at += n;
      this.squeeze ||= squeeze;
      if (this.filled === this.block) this.#flush();
    }
  }

  #flush() {
    const raw = this.part.subarray(0, this.filled);
    let out = this.squeeze ? this.zxc(raw, this.block) : null;
    if (!out || out.length * 100 > raw.length * 98) out = raw;
    this.sizes.push(out.length);
    this.sums.push(crc32(out));
    this.at += out.length;
    if (this.same && !this.squeeze) this.same(this.taken, raw.length); else this.sink(out === raw ? raw.slice() : out);
    this.taken += raw.length;
    this.filled = 0;
    this.squeeze = false;
  }

  // The whole file's size.
  finish() {
    if (this.filled) this.#flush();
    if (this.sizes.length !== this.count) throw new Error('a packed file of another size than it said');
    const n = this.count, index = new Uint8Array(n * 8 + 20), v = new DataView(index.buffer);
    this.sizes.forEach((s, i) => v.setUint32(i * 4, s, true));
    this.sums.forEach((s, i) => v.setUint32((n + i) * 4, s, true));
    v.setUint32(n * 8, crc32(index.subarray(0, n * 8), crc32(this.head)), true);
    v.setBigUint64(n * 8 + 4, BigInt(this.at), true);
    index.set(ascii('RXLZ4END'), n * 8 + 12);
    this.sink(index);
    return this.at + index.length;
  }
}

// zxc(bytes, block) of wasm/zxc.mjs, level 7 as the port's tool.
export function zxcTool(m, level = 7) {
  let room = 0, src = 0, dst = 0;
  return (bytes, block) => {
    if (bytes.length > room) {
      if (src) { m._zxc_free(src); m._zxc_free(dst); }
      room = Math.max(bytes.length, block);
      src = m._zxc_malloc(room);
      dst = m._zxc_malloc(m._zxc_bound(room));
    }
    m.HEAPU8.set(bytes, src);
    const n = m._zxc_pack(src, bytes.length, dst, m._zxc_bound(bytes.length), level, block);
    return n > 0 ? m.HEAPU8.slice(dst, dst + n) : null;
  };
}
