// unleashed-nx-installer: the page's own files, for its workers. A dozen workers ask for theirs at the same moment, so one that fails is asked for again.
const here = new URL('../', import.meta.url);

export async function again(what, tries = 5) {
  for (let k = 1; ; k++) {
    try {
      return await what(k);
    } catch (e) {
      if (k >= tries || e.final) throw e;
      await new Promise((r) => setTimeout(r, 300 * k * k));
    }
  }
}

// (no-cache: the browser asks whether its copy is current, so a kept one never meets a newer release.)
export const get = (path) => again(async () => {
  let r;
  try {
    r = await fetch(new URL(path, here), { cache: 'no-cache' });
    if (r.ok) return new Uint8Array(await r.arrayBuffer());
  } catch {
    throw new Error(`A part of this page (${path}) could not be loaded. Is the connection still there? Load the page again.`);
  }
  throw Object.assign(new Error(`A part of this page (${path}) could not be loaded: HTTP ${r.status}. Load the page again.`), { final: r.status < 500 && r.status !== 429 });
});
export const getJson = async (path) => JSON.parse(new TextDecoder().decode(await get(path)));

// (An import that failed may be remembered as failed: another address for each try.)
export const part = (path) => again(async (k) => {
  try {
    return await import(new URL(k > 1 ? `${path}?${k}` : path, here).href);
  } catch (e) {
    throw e instanceof SyntaxError ? Object.assign(e, { final: true }) : new Error(`A part of this page (${path}) could not be loaded. Is the connection still there? Load the page again.`);
  }
});

// An Emscripten module's factory, its .wasm compiled while it loads: no copy of its bytes stays in the worker (DXC's are 17 MB), and the browser shares the machine code
// between the workers of the page.
const memories = [];
export async function wasm(name) {
  const factory = (await part(`wasm/${name}`)).default, file = `wasm/${name.replace(/\.mjs$/, '.wasm')}`;
  const compiled = await WebAssembly.compileStreaming(fetch(new URL(file, here), { cache: 'no-cache' })).catch(async () => WebAssembly.compile(await get(file)));
  return (settings = {}) => new Promise((resolve, reject) => {
    const instantiateWasm = (imports, done) => {
      WebAssembly.instantiate(compiled, imports).then((instance) => {
        const memory = Object.values(instance.exports).find((e) => e instanceof WebAssembly.Memory);
        if (memory) memories.push(new WeakRef(memory));
        done(instance, compiled);
      }).catch(reject);
      return {};
    };
    factory(Object.assign(settings, { instantiateWasm })).then(resolve, reject);
  });
}
// How much memory the modules of this worker have taken. It only grows.
export const heapBytes = () => memories.reduce((n, m) => n + (m.deref()?.buffer.byteLength ?? 0), 0);

export const python = async () => {
  const { loadPyodide } = await part('vendor/pyodide/pyodide.mjs'), index = new URL('vendor/pyodide/', here).href;
  return { loadPyodide: (settings) => again(() => loadPyodide(settings)), index };
};
