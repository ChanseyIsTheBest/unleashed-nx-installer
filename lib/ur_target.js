// unleashed-nx-installer: where the finished files go. Both kinds have
//   put(path, chunks, size)   one file from an (async) iterable of Uint8Arrays; it is there whole or not at all
//   and, a folder only:  read(path) -> { size, slice } or null;  remove(path);  list(path) -> [names]
import { ZipWriter } from './zip.js';

// Errors of the browser's file functions, in words. what: the file being written.
export function explain(error, what) {
  const text = `${error?.name ?? ''} ${error?.message ?? error}`;
  if (/QuotaExceeded|no space|not enough space|disk (is )?full|ENOSPC/i.test(text)) return `The card or drive is full (while writing ${what}).`;
  if (/NotAllowed|NoModificationAllowed|permission/i.test(text)) return `The browser may not write to this folder any more, or the card is write-protected (${what}).`;
  if (/NotFound|InvalidState|NotReadable|could not be (read|found)/i.test(text)) return `${what} could not be read or written: was the card or drive removed, or the file moved or changed?`;
  return `${what}: ${error?.message ?? error}`;
}

// The folder below the chosen one that the port lives in: the folder itself when it is UnleashedRecomp, else switch/UnleashedRecomp in it, whatever of that is chosen.
export const placeIn = (name) => (/^UnleashedRecomp$/i.test(name) ? '' : /^switch$/i.test(name) ? 'UnleashedRecomp/' : 'switch/UnleashedRecomp/');

export function folderTarget(root, below = placeIn(root.name)) {
  const folders = new Map([['', Promise.resolve(root)]]);
  const folder = (path, create) => {
    if (folders.has(path)) return folders.get(path);
    const at = path.lastIndexOf('/', path.length - 2) + 1;
    const made = folder(path.slice(0, at), create).then((up) => up.getDirectoryHandle(path.slice(at, -1), { create }));
    if (create) folders.set(path, made);
    return made;
  };
  const split = (path) => { const whole = below + path, at = whole.lastIndexOf('/') + 1; return [whole.slice(0, at), whole.slice(at)]; };
  const missing = (e) => { if (e?.name === 'NotFoundError') return null; throw e; };
  return {
    kind: 'folder',
    place: `${root.name}/${below}`.replace(/\/$/, ''),
    async put(path, chunks) {
      const [up, name] = split(path), into = await folder(up, true);
      const before = await into.getFileHandle(name).catch(missing);
      const file = await into.getFileHandle(name, { create: true });
      // (The browser writes to a file of its own beside it and puts it in the place of this one at close().)
      let out = null;
      try {
        out = await file.createWritable();
        for await (const c of chunks) await out.write(c);
        await out.close();
      } catch (e) {
        await out?.abort().catch(() => {});
        if (!before) await into.removeEntry(name).catch(() => {});  // the empty file that getFileHandle made
        throw e;
      }
    },
    async read(path) {
      const [up, name] = split(path);
      const into = await folder(up, false).catch(missing), file = await into?.getFileHandle(name).catch(missing);
      return file ? file.getFile() : null;
    },
    async remove(path) {
      const [up, name] = split(path);
      await (await folder(up, false).catch(missing))?.removeEntry(name).catch(missing);
    },
  };
}

// sink { write(bytes), close(), abort() }: the download.
export function zipTarget(sink) {
  const zip = new ZipWriter(sink);
  return {
    kind: 'zip',
    place: 'switch/UnleashedRecomp',
    put: (path, chunks) => zip.addStream(`switch/UnleashedRecomp/${path}`, chunks),
    finish: () => zip.finish(),
  };
}
