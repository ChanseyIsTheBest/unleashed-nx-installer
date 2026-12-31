// unleashed-nx-installer: a Web Worker for the game's files (lib/ur_convert.js).
import { buffersOf, fileWorker } from './lib/ur_convert.js';
import { canEncodeHevc, openEncoder } from './lib/ur_movie.js';
import { heapBytes, wasm } from './lib/ur_load.js';
import { openStore } from './lib/ur_scratch.js';

const handle = fileWorker({ factory: wasm, encoder: { can: canEncodeHevc, open: openEncoder }, store: openStore, heap: heapBytes });
self.onmessage = async ({ data }) => { const answer = await handle(data); self.postMessage(answer, buffersOf(answer)); };
self.postMessage({ ready: true });
