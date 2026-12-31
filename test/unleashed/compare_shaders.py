#!/usr/bin/env python3
"""The page's shaders (shaders_node.mjs, or a deko3d_shaders.bin the page made) against the port's native deko3d_shaders.bin.

    python test/unleashed/compare_shaders.py <port folder> <folder of shaders_node.mjs> [--uam uam.exe] [--list differing.txt]

Texts are compared as they are, then with their temporaries (_123) numbered by their first use. With --uam the shaders that still differ are compiled
as they are (no constants) and their code compared: the same bytes, or instructions and registers of both.
"""
import argparse
import collections
import concurrent.futures
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
from compression import zstd


def package(path):
    """{hash: (stage, text, facts, components, bits)}"""
    d = open(path, 'rb').read()
    magic, version, count, dictionary, table, data = struct.unpack_from('<4s5I', d)
    assert magic == b'URDK' and version == 3
    zdict, out = zstd.ZstdDict(d[32:32 + dictionary]), {}
    for i in range(count):
        r = struct.unpack_from('<Q14I', d, table + 64 * i)
        text = zstd.decompress(d[data + r[1]:data + r[1] + r[2]], zstd_dict=zdict)
        assert len(text) == r[4]
        out[r[0]] = (r[6], text.decode(), r[7], r[8:11], r[11:15])
    return out


def numbered(text):
    names = {}
    return re.sub(r'\b_\d+\w*', lambda m: names.setdefault(m.group(), f'_t{len(names)}'), text)


def compiled(uam, pixel, text):
    with tempfile.TemporaryDirectory() as folder:
        source, out = os.path.join(folder, 's.glsl'), os.path.join(folder, 's.dksh')
        open(source, 'w', encoding='utf-8', newline='\n').write(text)
        r = subprocess.run([uam, '-s', 'frag' if pixel else 'vert', '-o', out, source], capture_output=True, text=True)
        return open(out, 'rb').read() if r.returncode == 0 else r.stderr


def size(dksh):
    """(instructions, registers) of a DKSH with one program: its code without the scheduling words; the program header's register count."""
    control, code, programs = struct.unpack_from('<3I', dksh, 8)
    kind, header = struct.unpack_from('<2I', dksh, programs)
    entry, registers = struct.unpack_from('<2I', dksh, programs + 8)
    return kind, code, registers


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('port')
    ap.add_argument('made')
    ap.add_argument('--uam')
    ap.add_argument('--list')
    ap.add_argument('--show', type=int, default=0)
    a = ap.parse_args()
    native = package(os.path.join(a.port, 'UnleashedRecompLib', 'shader', 'deko3d_shaders.bin'))
    masks = {int(h, 16): [int(x) for x in rest.split(',')] for h, rest in
             re.findall(r'\{ (0x\w+), ([\d, ]+) \}', open(os.path.join(a.port, 'UnleashedRecompLib', 'shader', 'shader_cache_deko3d.cpp')).read())}
    count, differ, numbers = collections.Counter(), [], collections.Counter()
    for row in json.load(open(os.path.join(a.made, 'rows.json'))):
        h = int(row['hash'], 16)
        stage, text, facts, components, bits = native[h]
        assert (stage == 4) == row['pixel']
        mine = open(os.path.join(a.made, f"{'ps' if row['pixel'] else 'vs'}_{row['hash']}.glsl"), encoding='utf-8', newline='').read()
        kind = 'same' if mine == text else 'same but numbering' if numbered(mine) == numbered(text) else 'differ'
        count[kind, 'pixel' if row['pixel'] else 'vertex'] += 1
        if kind == 'differ':
            differ.append((h, row['pixel'], mine, text))
        for name, got, wanted in (('facts', row['facts'], facts), ('components', tuple(row['components']), components), ('bits', tuple(row['bits']), bits),
                                  ('row', [row['row'][0] | row['bits'][0] & DARK, *row['row'][1:]], masks[h])):
            if got != wanted:
                numbers[name] += 1
                if numbers[name] < 4:
                    print(f'{h:016X}: {name} {got} native {wanted}')
    print(', '.join(f'{k[1]} {k[0]}: {v}' for k, v in sorted(count.items())), '| numbers that differ:', dict(numbers) or 'none')
    for h, _, mine, text in differ[:a.show]:
        import difflib
        print(f'{h:016X}')
        print('\n'.join(list(difflib.unified_diff(numbered(text).split('\n'), numbered(mine).split('\n'), 'native', 'page', lineterm='', n=0))[:30]))
    if a.list:
        open(a.list, 'w').writelines(f"{'ps' if p else 'vs'}_{h:016X}\n" for h, p, _, _ in differ)
    if a.uam and differ:
        with concurrent.futures.ThreadPoolExecutor(6) as pool:
            pairs = list(pool.map(lambda x: (compiled(a.uam, x[1], x[2]), compiled(a.uam, x[1], x[3])), differ))
        print(f'compiled as they are: {sum(m == n for m, n in pairs)} of {len(pairs)} the same bytes')


if __name__ == '__main__':
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'py'))
    from port_passes import DARK_BITS as DARK
    sys.exit(main())
