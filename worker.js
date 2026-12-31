// unleashed-nx-installer: checks the player's files and makes the folder for the SD card, off the page's thread (lib/ur_install.js). The download stream is
// nfsmw-nx-installer's (StevensND, GPL-3.0), from the renut ultimate installer.
//   in   { cmd: 'check', parts, plan }, { cmd: 'install', parts, options, folder | port, below, plan }, { cmd: 'stop' }. plan: how many workers (lib/ur_plan.js), counted
//        once and by the page alone.
//   out  { type: 'progress', step, fraction } | 'log' | 'start' (the zip can be asked for) | 'checked', bad | 'done', result | 'error', message | 'stopped'
import { workerPool } from './lib/pool.js';
import { filesTool } from './lib/ur_files.js';
import { checkParts, install } from './lib/ur_install.js';
import { again, get, getJson, wasm } from './lib/ur_load.js';
import { dropScratch, openScratch } from './lib/ur_scratch.js';
import { folderTarget, zipTarget } from './lib/ur_target.js';
import { translator } from './lib/ur_translate.js';

const quiet = () => ({ print: () => {}, printErr: () => {} });
const stop = new AbortController();
const say = (type, more = {}) => self.postMessage({ type, ...more });

// count workers of a script, each ready. One that dies (no memory left, mostly) ends the whole run. One whose answer says it is `worn` gets no further job: a new one takes
// its place, and it is ended when it has answered what it still has. (Its WebAssembly's memory never shrinks, and what the browser itself holds for a movie goes with it.)
async function start(script, count) {
  const dead = (e) => new Error(`A worker of this page stopped${e.message ? `: ${e.message}` : ''}. The computer may be out of memory: close other programs and tabs and start again.`);
  const alive = new Set();
  let over = false;
  const workers = await Promise.all(Array.from({ length: count }, async () => {
    let hear = () => {}, now = null;
    const make = async () => {
      // (One that does not even start could not load its parts, mostly: again.)
      const w = await again(() => new Promise((resolve, reject) => {
        const one = new Worker(new URL(script, import.meta.url), { type: 'module' });
        alive.add(one);
        one.onmessage = () => resolve(one);
        one.onerror = (e) => { e.preventDefault?.(); one.terminate(); alive.delete(one); reject(e.message ? dead(e) : new Error('A part of this page could not be loaded. Is the connection still there? Load the page again.')); };
      }));
      const me = { w, jobs: 0, worn: false };
      w.onerror = (e) => { e.preventDefault?.(); stop.abort(dead(e)); };
      w.onmessage = ({ data }) => {
        me.jobs--;
        if (data.worn && !me.worn) { me.worn = true; now = make(); now.catch((e) => { if (!over) stop.abort(e); }); }
        if (me.worn && !me.jobs) { w.terminate(); alive.delete(w); }
        hear(data);
      };
      if (over) w.terminate();
      return me;
    };
    now = make();
    await now;
    return { post: (m, x) => { now.then((me) => { me.jobs++; me.w.postMessage(m, x); }).catch(() => {}); }, onMessage: (f) => { hear = f; } };
  }));
  return { ...workerPool(workers), stop: () => { over = true; alive.forEach((w) => w.terminate()); alive.clear(); } };
}

// Sends chunks only when the download has asked for more ("pull"). Small writes go together: each chunk is a way through three threads, and there are 3,500 files.
const CHUNK = 4 << 20;
function portSink(port) {
  let credits = 0, cancelled = false, waiting = null;
  const gone = () => { const e = new Error('The download was cancelled in the browser.'); stop.abort(e); return e; };
  port.onmessage = ({ data }) => {
    if (data.type === 'pull') credits++;
    else if (data.type === 'cancel') { cancelled = true; gone(); }
    if (waiting) { const wake = waiting; waiting = null; wake(); }
  };
  let held = new Uint8Array(CHUNK), filled = 0;
  const flush = async () => {
    if (!filled) return;
    const bytes = held.subarray(0, filled);
    filled = 0;
    await send(bytes);
  };
  const send = async (bytes) => {
    while (!credits && !cancelled && !stop.signal.aborted) await new Promise((resolve) => { waiting = resolve; stop.signal.addEventListener('abort', resolve, { once: true }); });
    if (cancelled) throw gone();
    stop.signal.throwIfAborted();
    credits--;
    const copy = bytes.slice();
    port.postMessage({ type: 'chunk', buffer: copy.buffer }, [copy.buffer]);
  };
  return {
    async write(bytes) {
      if (filled + bytes.length > CHUNK) await flush();
      if (bytes.length >= CHUNK) return send(bytes);
      held.set(bytes, filled);
      filled += bytes.length;
    },
    async close() { await flush(); port.postMessage({ type: 'end' }); },
    fail(message) { port.postMessage({ type: 'error', message }); },  // The browser shows the download as failed, and leaves no file.
  };
}


let last = 0, lastStep = '';
const progress = (step, fraction) => {
  const now = performance.now();
  if (now - last < 100 && fraction < 1 && step === lastStep) return;
  last = now;
  lastStep = step;
  say('progress', { step, fraction });
};

const commands = {
  async check({ parts, plan }) {
    const pool = await start('./ur_file_worker.js', plan.files);
    say('checked', { bad: await checkParts({ parts, pool, signal: stop.signal, progress: (f) => progress('check', f) }) });
  },
  async install({ parts, options, folder, port, below, plan }) {
    const sink = port && portSink(port);
    let pool = null, closeScratch = null;
    try {
      const manifest = await getJson('release/manifest.json');
      const [recorded, lean, common] = await Promise.all(['pipeline_state_cache.h', 'scene_lean_shaders.inl', 'shader_common.h'].map((n) => get(`release/${n}`)));
      const program = manifest.program && !options.noProgram ? await get(`release/${manifest.program.file}`) : null;
      if (program) {
        const sum = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', program)), (b) => b.toString(16).padStart(2, '0')).join('');
        if (sum !== manifest.program.sha256) throw new Error('The program that came with this page is not whole. Load the page again.');
      }
      const module = async (name) => (await wasm(name))(quiet());
      closeScratch = await openScratch();
      pool = await start('./ur_file_worker.js', plan.files);
      const [files, small, hlsl] = await Promise.all(['unleashed_files.mjs', 'unleashed_files.mjs', 'unleashed_hlsl.mjs'].map(module));
      if (port) say('start');
      const result = await install({
        parts, options, target: folder ? folderTarget(folder, below) : zipTarget(sink), release: { manifest, recorded, lean, program },
        tools: { files: filesTool(files), small: filesTool(small), translator: translator(hlsl, common), drop: dropScratch },
        pools: { files: pool, shaders: (n) => start('./ur_shader_worker.js', n), plan },
        signal: stop.signal, progress, log: (text) => say('log', { text }),
      });
      say('done', { result, program: !!program });
    } catch (e) {
      sink?.fail(e.message);
      throw e;
    } finally {
      pool?.stop();
      await closeScratch?.();
    }
  },
};

self.onmessage = async ({ data }) => {
  if (data.cmd === 'stop') { stop.abort(Object.assign(new Error('Stopped.'), { stopped: true })); return; }
  try {
    await commands[data.cmd](data);
  } catch (e) {
    const why = stop.signal.aborted ? stop.signal.reason : e;
    if (why.stopped) say('stopped'); else say('error', { message: why.message || String(why) });
  }
};
