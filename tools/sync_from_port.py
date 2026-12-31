#!/usr/bin/env python3
"""Copies the port's own Python shader tools and tables into the page (py/, release/), unchanged, and writes the numbers that its shader file has to carry
(release/manifest.json): an NRO only takes a file made with its own tools (tools/deko3d/shader_file.py of the port).

    python tools/sync_from_port.py <the port's folder> [<another>]       copy; a file the first does not have (a submodule's) from the next
    python tools/sync_from_port.py <the port's folder> [<another>] --check    only say what differs
"""
import argparse
import json
import os
import re
import shutil
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILES = {
    'py/deko3d_glsl.py': 'tools/deko3d/deko3d_glsl.py',
    'py/deko3d_glsl_opt.py': 'tools/deko3d/deko3d_glsl_opt.py',
    'py/port_passes.py': 'tools/deko3d/port_passes.py',
    'py/pack_shaders.py': 'tools/deko3d/pack_shaders.py',
    'py/variants.py': 'tools/deko3d/variants.py',
    'release/pipeline_state_cache.h': 'UnleashedRecomp/gpu/cache/pipeline_state_cache.h',
    'release/scene_lean_shaders.inl': 'UnleashedRecomp/gpu/scene_lean_shaders.inl',
    'release/shader_common.h': 'tools/XenosRecomp/XenosRecomp/shader_common.h',
}


def numbers(ports):
    """What the page has to know of the port's tools: shader_file.py's number of them, uam's tag, the passes, the bits for black lights, how many shaders."""
    folder = next(f for f in (os.path.join(p, 'tools', 'deko3d') for p in ports) if os.path.isfile(os.path.join(f, 'shader_file.py')))
    sys.path.insert(0, folder)
    import port_passes
    import shader_file
    with open(os.path.join(folder, 'pack_shaders.py'), encoding='utf-8') as f:
        packer = f.read()
    with open(os.path.join(folder, 'variants.py'), encoding='utf-8') as f:
        compiler = re.search(r"^COMPILER_TAG = b'([^'\\\\]*)", f.read(), re.M).group(1)
    passes = re.search(r"^PASSES = '([\w,]+)'", packer, re.M).group(1).split(',')
    # A pass that needs the renderer's half is left out when gpu/video.cpp does not have it (pack_shaders.py, NEEDS).
    needs = dict(re.findall(r"'(\w+)': '(\w+)'", re.search(r'^NEEDS = \{(.*)\}', packer, re.M).group(1)))
    renderer = next(f for f in (os.path.join(p, 'UnleashedRecomp', 'gpu', 'video.cpp') for p in ports) if os.path.isfile(f))
    with open(renderer, encoding='utf-8') as f:
        renderer = f.read()
    return {'chain': f'{shader_file.chain_id(ports):016x}', 'compiler': compiler, 'passes': ','.join(p for p in passes if needs.get(p, '') in renderer),
            'darkBits': port_passes.DARK_BITS, 'shaders': 1385}


# The game, its update and the six packs (UnleashedRecomp/install/installer.cpp): the table's file, the folder on the card, the pack's Type in its DLC.xml.
PARTS = [
    ('game', 'the game', 'game', 'default.xex', None),
    ('update', 'the title update', 'update', 'default.xexp', None),
    ('spagonia', 'Spagonia Adventure Pack', 'dlc/Spagonia Adventure Pack', 'DLC.xml', 1),
    ('chunnan', 'Chun-nan Adventure Pack', 'dlc/Chun-nan Adventure Pack', 'DLC.xml', 2),
    ('mazuri', 'Mazuri Adventure Pack', 'dlc/Mazuri Adventure Pack', 'DLC.xml', 3),
    ('holoska', 'Holoska Adventure Pack', 'dlc/Holoska Adventure Pack', 'DLC.xml', 4),
    ('apotos_shamar', 'Apotos & Shamar Adventure Pack', 'dlc/Apotos & Shamar Adventure Pack', 'DLC.xml', 5),
    ('empire_city_adabat', 'Empire City & Adabat Adventure Pack', 'dlc/Empire City & Adabat Adventure Pack', 'DLC.xml', 7),
]


def tables(ports):
    """release/files.json: every file the port's own installer asks for, with the XXH3 checksums it accepts (UnleashedRecomp/install/hashes)."""
    parts = []
    for name, title, folder, marker, dlc_type in PARTS:
        path = next(f for f in (os.path.join(p, 'UnleashedRecomp', 'install', 'hashes', f'{name}.cpp') for p in ports) if os.path.isfile(f))
        with open(path, encoding='utf-8') as f:
            text = f.read()
        hashes = [f'{int(h):016x}' for h in re.findall(r'^\s+(\d+)ULL,', text, re.M)]
        files, at = [], 0
        for file, count in re.findall(r'^\s+\{ "((?:[^"\\]|\\.)*)", (\d+) \},', text, re.M):
            files.append([file, *hashes[at:at + int(count)]])
            at += int(count)
        if at != len(hashes) or not any(f[0] == marker for f in files):
            sys.exit(f'sync_from_port: {path} is not as expected')
        parts.append({'id': name, 'title': title, 'folder': folder, 'marker': marker, 'type': dlc_type, 'files': files})
    return parts


def write_json(name, new, check):
    path = os.path.join(HERE, 'release', name)
    text = json.dumps(new, indent=1 if name == 'manifest.json' else None, separators=None if name == 'manifest.json' else (',', ':'), ensure_ascii=False) + '\n'
    if os.path.isfile(path) and open(path, encoding='utf-8').read() == text:
        return False
    if not check:
        with open(path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(text)
    return True


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('port', nargs='+')
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    differ = []
    for here, there in FILES.items():
        source = next((f for f in (os.path.join(p, there) for p in a.port) if os.path.isfile(f)), None)
        target = os.path.join(HERE, here)
        if source is None:
            sys.exit(f'sync_from_port: no {there} in {", ".join(a.port)}')
        with open(source, 'rb') as f:
            wanted = f.read()
        if os.path.isfile(target) and open(target, 'rb').read() == wanted:
            continue
        differ.append(here)
        if not a.check:
            os.makedirs(os.path.dirname(target), exist_ok=True)
            shutil.copyfile(source, target)
    manifest = os.path.join(HERE, 'release', 'manifest.json')
    old = json.load(open(manifest, encoding='utf-8')) if os.path.isfile(manifest) else {}
    for name, new in (('manifest.json', {**old, **numbers(a.port)}), ('files.json', tables(a.port))):
        if write_json(name, new, a.check):
            differ.append(f'release/{name}')
    print(f'{len(FILES) + 2} files, {len(differ)} {"differ" if a.check else "copied"}' + (': ' + ', '.join(differ) if differ else ''))
    return 1 if a.check and differ else 0


if __name__ == '__main__':
    sys.exit(main())
