// lib/ur_worker.js on a Node thread, for the tests here (the page's is ur_shader_worker.js on a Web Worker).
import { parentPort } from 'node:worker_threads';
import { shaderWorker } from '../../lib/ur_worker.js';
import { load } from './node_tools.mjs';

const handle = shaderWorker(load);
parentPort.on('message', async (data) => parentPort.postMessage(await handle(data)));
parentPort.postMessage({ ready: true });
