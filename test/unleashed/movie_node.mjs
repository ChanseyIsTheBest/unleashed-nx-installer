// lib/ur_movie.js in Node, with ffmpeg in the place of the browser's encoder: everything but WebCodecs. The port's sfd_hevc.py --check, reader_test and player_test
// judge what it writes.
//   node test/unleashed/movie_node.mjs <in.sfd> <out.sfd.hevc.lz4b> [<out.sfd.hevc>] [--ffmpeg=<ffmpeg>] [--codec=hevc_nvenc]
import fs from 'node:fs';
import { convertMovie } from '../../lib/ur_movie.js';
import { zxcTool } from '../../lib/ur_blocks.js';
import { movieSound } from '../../lib/ur_sound.js';
import { ffmpegEncoder } from './ffmpeg_encoder.mjs';
import { fileOnDisk, fileTools, load } from './node_tools.mjs';

const [from, to, plain] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const option = (name, value) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || `=${value}`).split('=')[1];
const quiet = () => ({ print: () => {}, printErr: () => {} });  // (a new one for each: the module becomes it)

const mod = async (name) => (await load.factory(name))(quiet());
const tools = { mpeg1: await mod('mpeg1.mjs'), lz4: await mod('lz4.mjs'), zxc: zxcTool(await mod('zxc.mjs')), encoder: ffmpegEncoder({ ffmpeg: option('ffmpeg', process.env.FFMPEG || 'ffmpeg'), nvenc: option('codec', '') === 'hevc_nvenc' }), sound: async () => movieSound(await mod('unleashed_sound.mjs')) }, t = Date.now();
const files = await fileTools(), file = fileOnDisk(from);
const made = await convertMovie({ size: file.size, read: async (o, n) => new Uint8Array(await file.slice(o, o + n).arrayBuffer()) }, tools, { hasher: files.hasher });
const whole = async (chunks) => Buffer.concat(await Promise.all(chunks.map(async (c) => (c instanceof Uint8Array ? c : new Uint8Array(await c.arrayBuffer())))));
fs.writeFileSync(to, await whole(made.chunks));
if (plain) {
  // (the same without its blocks, for sfd_hevc.py --check, by a writer that stores everything)
  const stored = await convertMovie({ size: file.size, read: async (o, n) => new Uint8Array(await file.slice(o, o + n).arrayBuffer()) }, { ...tools, zxc: () => null });
  const b = await whole(stored.chunks), size = Number(b.readBigUInt64LE(16));
  fs.writeFileSync(plain, b.subarray(32, 32 + size));
}
console.log(`${from.split('/').pop()}: ${made.width}x${made.height}, ${made.pictures} pictures at ${made.fps.toFixed(3)}, hash ${made.hash}; ${(file.size / 1e6).toFixed(2)} -> ${(made.bytes / 1e6).toFixed(2)} MB, H.265 ${(made.h265 / 1e6).toFixed(2)}, sound ${JSON.stringify(made.sound)}; ${((Date.now() - t) / 1000).toFixed(0)} s`);
