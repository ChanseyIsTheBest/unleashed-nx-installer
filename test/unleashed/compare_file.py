#!/usr/bin/env python3
"""An unleashed_shaders.bin of the page against another one (tools/deko3d/shader_file.py's from the port's native packages): every shader's text and numbers,
every compiled variant's bytes.

    python test/unleashed/compare_file.py <the page's> <the native one>
"""
import collections
import struct
import sys
from compression import zstd

sys.path.insert(0, __file__.rsplit('compare_file.py', 1)[0] or '.')
from compare_shaders import numbered


def open_file(path):
    d = open(path, 'rb').read()
    assert d[:4] == b'URSF'
    compiler, chain, total, rows, rows_at, a, an, b, bn = struct.unpack_from('<16sQQ6I', d, 8)
    assert total == len(d)
    table = {r[0]: r[1:6] for r in struct.iter_unpack('<Q6I', d[rows_at:rows_at + 32 * rows])}
    return dict(compiler=compiler, chain=chain, table=table, shaders=d[a:a + an], variants=d[b:b + bn])


def shaders(d):
    _, version, count, dictionary, table, data = struct.unpack_from('<4s5I', d)
    zdict = zstd.ZstdDict(d[32:32 + dictionary])
    out = {}
    for i in range(count):
        r = struct.unpack_from('<Q14I', d, table + 64 * i)
        out[r[0]] = (r[6:], zstd.decompress(d[data + r[1]:data + r[1] + r[2]], zstd_dict=zdict).decode())
    return out


def variants(d):
    _, version, count, dictionary, table, data = struct.unpack_from('<4s5I', d)
    zdict = zstd.ZstdDict(d[32:32 + dictionary]) if dictionary else None
    options = {'zstd_dict': zdict} if zdict else {}
    return {k: zstd.decompress(d[data + at:data + at + n], **options) for k, at, n, size, _ in (struct.unpack_from('<Q4I', d, table + 24 * i) for i in range(count))}


def fnv1a64(data):
    h = 0xcbf29ce484222325
    for b in data:
        h = (h ^ b) * 0x100000001b3 & 0xffffffffffffffff
    return h


def main(page, native):
    p, n = open_file(page), open_file(native)
    print('compiler and tools the same:', p['compiler'] == n['compiler'], p['chain'] == n['chain'], '| table rows that differ:', sum(p['table'].get(h) != r for h, r in n['table'].items()),
          'of', len(n['table']), '| more in the page\'s:', len(p['table'].keys() - n['table'].keys()))
    ps, ns = shaders(p['shaders']), shaders(n['shaders'])
    kinds = collections.Counter()
    for h, (numbers, text) in ns.items():
        mine = ps.get(h)
        kinds['missing' if not mine else 'same' if mine[1] == text else 'same but numbering' if numbered(mine[1]) == numbered(text) else 'differ'] += 1
        kinds['other numbers'] += mine is not None and mine[0] != numbers
    print('shaders:', dict(kinds))
    pv, nv = variants(p['variants']), variants(n['variants'])
    # The keys are of the texts: with another numbering they differ, so the variants are matched by their code.
    codes = collections.Counter(pv.values())
    same_key = sum(k in pv for k in nv)
    print(f'variants: {len(pv)} in the page\'s, {len(nv)} in the native; {same_key} under the same key, {sum(pv.get(k) == v for k, v in nv.items())} of them the same bytes; '
          f'{sum(v in codes for v in nv.values())} of the native ones have the same code somewhere in the page\'s')
    return p, n, ps, ns, pv, nv


if __name__ == '__main__':
    main(*sys.argv[1:3])
