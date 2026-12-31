// unleashed-nx-installer: what is too big for the memory goes to files of the browser's own on this computer (its private file system, "origin private"): a movie's
// H.265 pictures, up to 340 MB for one, of which the finished file's end is then taken as it lies there. A store:
//   write(bytes)  at its end, at once       size       read(offset, length) -> Uint8Array
//   part(from, to) -> what ur_install.js reads its bytes from in pieces (a Blob on the page): the store must be closed by then and dropped afterwards
//   close()       drop()                    name       for dropScratch, by whoever got the parts
const FOLDER = 'unleashed-work';
const FULL = 'the browser has no room for its temporary files: about 1.5 GB must be free on the drive where it keeps its data (mostly C:)';

const full = () => Object.assign(new Error(FULL), { scratch: true });

const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });

// Takes the folder away, unless another tab is at work with it.
const clean = async () => {
  const gone = async (free) => { if (free) await (await navigator.storage.getDirectory()).removeEntry(FOLDER, { recursive: true }); };
  // (A worker that was ended a moment ago may still hold its file.)
  for (let k = 0; k < 10; k++) try { return await navigator.locks.request(FOLDER, { ifAvailable: true }, gone); } catch (e) { if (e.name !== 'NoModificationAllowedError') return; await new Promise((r) => { setTimeout(r, 200); }); }
};
// Before a run: what an earlier one left behind goes away. Returns the function that ends it: the same again, its workers must have ended.
export async function openScratch() {
  await clean();
  let end = () => {};
  await new Promise((known) => { navigator.locks.request(FOLDER, { mode: 'shared' }, () => { known(); return new Promise((r) => { end = r; }); }).catch(known); });
  return async () => { end(); await clean(); };
}

export const dropScratch = async (name) => { try { await (await folder()).removeEntry(name); } catch { /* the next run does it */ } };

export async function diskStore() {
  const name = crypto.randomUUID(), handle = await (await folder()).getFileHandle(name, { create: true }), file = await handle.createSyncAccessHandle();
  let size = 0, open = true;
  const store = {
    name,
    get size() { return size; },
    write(bytes) {
      let n = 0;
      try { while (n < bytes.length) { const k = file.write(bytes.subarray(n), { at: size + n }); if (!k) break; n += k; } } catch { n = -1; }
      if (n < bytes.length) throw full();
      size += n;
    },
    read(offset, length) {
      const out = new Uint8Array(Math.min(length, size - offset));
      for (let n = 0; n < out.length;) { const k = file.read(out.subarray(n), { at: offset + n }); if (!k) throw new Error('a temporary file of the browser could not be read'); n += k; }
      return out;
    },
    async close() {
      if (!open) return;
      open = false;
      file.close();
      const whole = await handle.getFile();
      store.part = (from, to) => whole.slice(from, to);
    },
    async drop() { if (open) { open = false; file.close(); } await dropScratch(name); },
  };
  return store;
}

// The same in memory: for a browser without such files, and for tests.
export async function memoryStore() {
  let pieces = [], size = 0;
  const each = (from, to) => {
    const out = [];
    for (let at = 0, i = 0; i < pieces.length && at < to; at += pieces[i++].length)
      if (at + pieces[i].length > from) out.push(pieces[i].subarray(Math.max(0, from - at), Math.min(pieces[i].length, to - at)));
    return out;
  };
  const store = {
    name: null,
    get size() { return size; },
    write(bytes) { pieces.push(bytes.slice()); size += bytes.length; },
    read(offset, length) {
      const list = each(offset, Math.min(size, offset + length)), out = new Uint8Array(list.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of list) { out.set(p, at); at += p.length; }
      return out;
    },
    async close() { store.part = (from, to) => new Blob(each(from, to)); },
    async drop() { pieces = []; },
  };
  return store;
}

export const openStore = () => (typeof FileSystemFileHandle !== 'undefined' && 'createSyncAccessHandle' in FileSystemFileHandle.prototype
  ? diskStore().catch((e) => { if (/Quota/.test(e.name)) throw full(); return memoryStore(); }) : memoryStore());
