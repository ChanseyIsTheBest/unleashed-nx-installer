// lib/ur_convert.js on a Node thread, for the tests here: files are paths, and ffmpeg stands in for the browser's H.265 encoder.
import { parentPort } from 'node:worker_threads';
import { buffersOf, fileWorker } from '../../lib/ur_convert.js';
import { ffmpegEncoder } from './ffmpeg_encoder.mjs';
import { fileOnDisk, load } from './node_tools.mjs';

const handle = fileWorker({ factory: load.factory, revive: (file) => fileOnDisk(file.disk), encoder: { can: async () => true, open: () => ffmpegEncoder() } });
parentPort.on('message', async (data) => { const answer = await handle(data); parentPort.postMessage(answer, buffersOf(answer)); });
parentPort.postMessage({ ready: true });
