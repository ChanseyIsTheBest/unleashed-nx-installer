// unleashed-nx-installer: a Web Worker for the shaders (lib/ur_worker.js).
import { shaderWorker } from './lib/ur_worker.js';
import { get, heapBytes, python, wasm } from './lib/ur_load.js';

const handle = shaderWorker({
  factory: wasm,
  python,
  readPy: async (name) => new TextDecoder().decode(await get(`py/${name}`)),
  readRelease: (name) => get(`release/${name}`),
  heap: heapBytes,
});
self.onmessage = async ({ data }) => self.postMessage(await handle(data));
self.postMessage({ ready: true });
