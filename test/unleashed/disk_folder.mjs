// A folder of the disk with the browser's FileSystemDirectoryHandle functions that lib/ur_target.js uses. full: writing ends with the browser's error for a full disk
// after so many bytes.
import fs from 'node:fs';
import path from 'node:path';
import { fileOnDisk } from './node_tools.mjs';

const missing = () => { throw new DOMException('A requested file or directory could not be found', 'NotFoundError'); };

export function diskFolder(where, { full = Infinity } = {}) {
  const state = { left: full };
  const folder = (at) => ({
    kind: 'directory',
    name: path.basename(at),
    async getDirectoryHandle(name, { create = false } = {}) {
      const p = path.join(at, name);
      if (!fs.existsSync(p)) create ? fs.mkdirSync(p) : missing();
      return folder(p);
    },
    async getFileHandle(name, { create = false } = {}) {
      const p = path.join(at, name);
      if (!fs.existsSync(p)) create ? fs.writeFileSync(p, '') : missing();
      return {
        getFile: async () => fileOnDisk(p),
        async createWritable() {
          const swap = `${p}.crswap`, fd = fs.openSync(swap, 'w');
          return {
            async write(bytes) {
              state.left -= bytes.length;
              if (state.left < 0) throw new DOMException('The operation failed because it would cause the application to exceed its storage quota.', 'QuotaExceededError');
              fs.writeSync(fd, bytes);
            },
            async close() { fs.closeSync(fd); fs.renameSync(swap, p); },
            async abort() { fs.closeSync(fd); fs.unlinkSync(swap); },
          };
        },
      };
    },
    async removeEntry(name) { const p = path.join(at, name); fs.existsSync(p) ? fs.unlinkSync(p) : missing(); },
  });
  return folder(where);
}
