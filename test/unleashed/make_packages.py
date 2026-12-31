#!/usr/bin/env python3
"""Makes Xbox 360 packages and disc images out of folders, for the tests of lib/ur_xcontent.js, lib/xiso.js and lib/ur_sources.js: laid out as the port's own
readers expect them (UnleashedRecomp/install/xcontent_file_system.cpp, iso_file_system.cpp; test/unleashed/port_readers.cpp reads them with those).

    python make_packages.py stfs <folder> <out>
    python make_packages.py svod <folder> <out>       (and <out>.data/)
    python make_packages.py iso <folder> <out.iso>
"""
import os
import struct
import sys

LEVELS = (170, 28900, 4913000)


def tree(folder):
    """[(path with /, size, full path)] and the folders, in name order."""
    files, folders = [], []
    for root, dirs, names in os.walk(folder):
        dirs.sort()
        rel = os.path.relpath(root, folder).replace(os.sep, '/')
        if rel != '.':
            folders.append(rel)
        for n in sorted(names):
            files.append(((rel + '/' if rel != '.' else '') + n, os.path.getsize(os.path.join(root, n)), os.path.join(root, n)))
    return files, folders


def stfs(folder, out):
    files, folders = tree(folder)
    # Folders first, so that every parent has its number.
    entries = [(f, None, None) for f in folders] + files
    number = {f: i for i, f in enumerate(folders)}
    table_blocks = -(-len(entries) // 64)
    block, places = table_blocks, []
    for path, size, _ in entries:
        n = 0 if size is None else -(-size // 0x1000)
        places.append((block, n))
        block += n
    total = block
    # (Not in order on purpose: a file's blocks are linked through the hash tables; here every second block pair of the largest file changes places.)
    order = {}
    largest = max(range(len(entries)), key=lambda i: places[i][1])
    first, count = places[largest]
    chain = list(range(first, first + count))
    for i in range(1, count - 2, 7):
        chain[i], chain[i + 1] = chain[i + 1], chain[i]
    order[largest] = chain

    base = 0xB000

    def offset(n):
        b = n
        for level in LEVELS:
            b += (n + level) // level
            if n < level:
                break
        return base + (b << 12)

    def hash_offset(n):
        if n < 170:
            return base
        b = (n // 170) * 171 + n // 28900 + 1
        return base + ((b if n < 28900 else b + 1) << 12)

    head = bytearray(base)
    head[0:4] = b'LIVE'
    struct.pack_into('>I', head, 0x340, 0xAD0E)
    head[0x379] = 0x24
    head[0x37B] = 1
    struct.pack_into('<H', head, 0x37C, table_blocks)
    struct.pack_into('>I', head, 0x395, total)
    with open(out, 'wb') as f:
        f.write(head)
        next_of = {}
        for b in range(table_blocks):
            next_of[b] = b + 1 if b + 1 < table_blocks else 0xFFFFFF
        for i, (path, size, full) in enumerate(entries):
            blocks = order.get(i, list(range(places[i][0], places[i][0] + places[i][1])))
            for a, b in zip(blocks, blocks[1:] + [0xFFFFFF]):
                next_of[a] = b
            if full:
                with open(full, 'rb') as source:
                    for b in blocks:
                        f.seek(offset(b))
                        f.write(source.read(0x1000).ljust(0x1000, b'\0'))
        for b, n in next_of.items():
            f.seek(hash_offset(b) + (b % 170) * 24 + 20)
            f.write(struct.pack('>I', 0x80000000 | n))
        for i, (path, size, full) in enumerate(entries):
            name = path.rsplit('/', 1)[-1].encode('latin1')
            parent = number[path.rsplit('/', 1)[0]] if '/' in path else 0xFFFF
            flags = len(name) | (0x80 if size is None else 0)
            blocks = order.get(i, [places[i][0]] if places[i][1] else [0])
            e = name.ljust(40, b'\0') + bytes([flags]) + struct.pack('<I', places[i][1])[:3] * 2 + struct.pack('<I', blocks[0])[:3] + struct.pack('>HI', parent, size or 0) + bytes(8)
            f.seek(offset(i // 64) + i % 64 * 64)
            f.write(e)
        f.seek(0, 2)
        f.write(bytes(-f.tell() % 0x1000))


def disc(folder, first_sector):
    """An XDVDFS file system from sector `first_sector` on: ([(sector, bytes or path)], root sector, root size)."""
    files, folders = tree(folder)
    children = {'': []}
    for d in folders:
        children[d] = []
    for path, size, full in files:
        children[path.rsplit('/', 1)[0] if '/' in path else ''].append((path.rsplit('/', 1)[-1], size, full, None))
    for d in folders:
        children[d.rsplit('/', 1)[0] if '/' in d else ''].append((d.rsplit('/', 1)[-1], 0, None, d))
    sizes, layout = {}, {}
    for d, items in children.items():
        items.sort(key=lambda x: x[0].upper())
        at, places = 0, []
        for name, *_ in items:
            n = (14 + len(name) + 3) & ~3
            if at // 2048 != (at + n - 1) // 2048:  # an entry does not cross a sector
                at = (at + 2047) & ~2047
            places.append(at)
            at += n
        sizes[d], layout[d] = max(at, 4), places
    sector, start = first_sector, {}
    for d in children:
        start[d] = sector
        sector += -(-sizes[d] // 2048)
    out = []
    for d, items in children.items():
        table = bytearray(b'\xff' * (-(-sizes[d] // 2048) * 2048))

        def node(lo, hi):  # a balanced tree
            if lo >= hi:
                return 0
            mid = (lo + hi) // 2
            left, right = node(lo, mid), node(mid + 1, hi)
            name, size, full, sub = items[mid]
            nonlocal sector
            if sub is not None:
                first, size, attributes = start[sub], sizes[sub] if children[sub] else 0, 0x10
            else:
                first, attributes = sector, 0x80
                out.append((sector, full))
                sector += -(-size // 2048)
            struct.pack_into('<HHIIBB', table, layout[d][mid], left // 4, right // 4, first, size, attributes, len(name))
            table[layout[d][mid] + 14:layout[d][mid] + 14 + len(name)] = name.encode('latin1')
            return layout[d][mid]

        # (The root of a table is its first entry: put the middle one there.)
        if items:
            mid = len(items) // 2
            items[0], items[mid] = items[mid], items[0]
            rest = sorted(range(1, len(items)), key=lambda i: items[i][0].upper())
            rest = [items[i] for i in rest]
            items[1:] = rest
            at, places = 0, []
            for name, *_ in items:
                n = (14 + len(name) + 3) & ~3
                if at // 2048 != (at + n - 1) // 2048:
                    at = (at + 2047) & ~2047
                places.append(at)
                at += n
            if at > len(table):
                raise SystemExit('make_packages: a table grew')
            layout[d] = places
            half = 1 + sum(1 for x in items[1:] if x[0].upper() < items[0][0].upper())
            left, right = node(1, half), node(half, len(items))
            name, size, full, sub = items[0]
            if sub is not None:
                first, size, attributes = start[sub], sizes[sub] if children[sub] else 0, 0x10
            else:
                first, attributes = sector, 0x80
                out.append((sector, full))
                sector += -(-size // 2048)
            struct.pack_into('<HHIIBB', table, 0, left // 4, right // 4, first, size, attributes, len(name))
            table[14:14 + len(name)] = name.encode('latin1')
        out.append((start[d], bytes(table)))
    return out, start[''], sizes[''], sector


def write_disc(f, place, content):
    for sector, what in content:
        if isinstance(what, bytes):
            for i in range(0, len(what), 2048):
                f.seek(place(sector + i // 2048))
                f.write(what[i:i + 2048])
        else:
            with open(what, 'rb') as source:
                n = 0
                while piece := source.read(2048):
                    f.seek(place(sector + n))
                    f.write(piece.ljust(2048, b'\0'))
                    n += 1


def iso(folder, out, base=0xFB20):
    content, root, size, end = disc(folder, 33)
    with open(out, 'wb') as f:
        f.truncate(base + end * 2048)
        f.seek(base + 32 * 2048)
        f.write(b'MICROSOFT*XBOX*MEDIA' + struct.pack('<II', root, size))
        write_disc(f, lambda s: base + s * 2048, content)


class Parts:
    """A ".data" folder's files, written at (part, offset)."""

    def __init__(self, folder):
        os.makedirs(folder, exist_ok=True)
        self.folder, self.files, self.at = folder, {}, None

    def seek(self, at):
        self.at = at

    def write(self, data):
        part, offset = self.at
        if part not in self.files:
            self.files[part] = open(os.path.join(self.folder, f'Data{part:04d}'), 'w+b')
        self.files[part].seek(offset)
        self.files[part].write(data)


def svod(folder, out):
    """The layout with the header at 0x2000 (enhanced GDF), as the store's games have it."""
    content, root, size, end = disc(folder, 36)

    def place(block):
        n = block + 2
        part, n = divmod(n, 0x14388)
        level0 = n // 0x198 + 1
        offset = n * 0x800 + (level0 + level0 // 0xA1C4 + 1) * 0x1000
        return (part + 1, offset % 0xA290000 + 0x2000) if offset >= 0xA290000 else (part, offset)

    parts = Parts(out + '.data')
    parts.seek((0, 0x2000))
    parts.write(b'MICROSOFT*XBOX*MEDIA' + struct.pack('<II', root, size))
    write_disc(parts, place, content)
    head = bytearray(0xB000)
    head[0:4] = b'LIVE'
    struct.pack_into('>I', head, 0x340, 0xAD0E)
    head[0x379] = 0x24
    head[0x391] = 0x40
    struct.pack_into('>I', head, 0x3A9, 1)
    with open(out, 'wb') as f:
        f.write(head)


if __name__ == '__main__':
    if len(sys.argv) != 4 or sys.argv[1] not in ('stfs', 'svod', 'iso'):
        sys.exit(__doc__)
    {'stfs': stfs, 'svod': svod, 'iso': iso}[sys.argv[1]](sys.argv[2], sys.argv[3])
