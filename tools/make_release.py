#!/usr/bin/env python3
"""Puts the port's program into release/ for the page.

    python tools/make_release.py --nro <UnleashedRecomp.nro> --version <what the page shows>
    python tools/make_release.py --check        is the program in release/ whole, and does it belong to the page's shader tools?
    python tools/make_release.py --remove

Only a program built with EXTERNAL_SHADERS=1 (UNLEASHED_RECOMP_SWITCH_EXTERNAL_SHADERS) from the same shader tools as the page's is taken: it names their number
("shader tools 0x...", UnleashedRecomp/gpu/deko3d_port.cpp), and release/manifest.json has the page's. A program with the game's shaders in it must not be given to
anyone, so one with the packages' marks in it is refused. So is one that cannot read what the page makes and could do nothing without the originals, which the page leaves
out: movies with their sound as Opus, and FFmpeg's decoder when the Switch's fails (seen by the names of their settings).
"""
import argparse
import hashlib
import json
import os
import re
import sys

HERE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'release')
MANIFEST, PROGRAM = os.path.join(HERE, 'manifest.json'), 'UnleashedRecomp.nro'


def why_not(nro, chain):
    if nro[16:20] != b'NRO0':
        return 'that is not an NRO'
    marks = set(re.findall(rb'shader tools 0x([0-9a-f]{16})ull', nro))
    if not marks:
        return 'that program does not read its shaders from a file (build it with EXTERNAL_SHADERS=1)'
    if marks != {chain.encode()}:
        return f'that program is made with the shader tools {b", ".join(sorted(marks)).decode()}, the page has {chain}: tools/sync_from_port.py, then the WebAssembly'
    if re.search(rb'URDK\x03\0\0\0|URDV\x01\0\0\0', nro):
        return "the game's shaders are inside that program"
    for name, what in ((b'SwitchOpusMovieSound', "the movies' sound as Opus"), (b'SwitchH265TestFail', "movies without their originals when the Switch's decoder fails")):
        if name not in nro:
            return f'that program is too old for the files of this page: it does not know {what}'
    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--nro')
    ap.add_argument('--version')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--remove', action='store_true')
    a = ap.parse_args()
    with open(MANIFEST, encoding='utf-8') as f:
        manifest = json.load(f)
    path = os.path.join(HERE, PROGRAM)
    if a.check:
        entry = manifest.get('program')
        if not entry:
            sys.exit('make_release: the page has no program')
        with open(os.path.join(HERE, entry['file']), 'rb') as f:
            nro = f.read()
        wrong = why_not(nro, manifest['chain']) or (hashlib.sha256(nro).hexdigest() != entry['sha256'] and 'the program is not the one release/manifest.json names')
        print(wrong or f'{entry["file"]} {entry["version"]}: {len(nro)} bytes, belongs to the page')
        return 1 if wrong else 0
    if a.remove:
        manifest.pop('program', None)
        if os.path.isfile(path):
            os.remove(path)
    else:
        if not a.nro or not a.version:
            ap.error('--nro and --version')
        with open(a.nro, 'rb') as f:
            nro = f.read()
        wrong = why_not(nro, manifest['chain'])
        if wrong:
            sys.exit(f'make_release: {wrong}')
        with open(path, 'wb') as f:
            f.write(nro)
        manifest['program'] = {'file': PROGRAM, 'sha256': hashlib.sha256(nro).hexdigest(), 'size': len(nro), 'version': a.version}
    with open(MANIFEST, 'w', encoding='utf-8', newline='\n') as f:
        f.write(json.dumps(manifest, indent=1, ensure_ascii=False) + '\n')
    print('removed' if a.remove else f'{PROGRAM} {a.version}: {len(nro)} bytes')
    return 0


if __name__ == '__main__':
    sys.exit(main())
