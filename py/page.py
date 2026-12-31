"""unleashed-nx-installer: what the page calls of the port's shader tools (copied unchanged by tools/sync_from_port.py), in Pyodide.

The tools import two modules that Pyodide does not have; the page brings its own zstd and XXH3 (WebAssembly), so here are stand-ins:
compression.zstd is never called by what is used here, xxhash.xxh3_64_intdigest asks the page (page.digest, set by lib/ur_py.js).
"""
import json
import os
import sys
import types


def _absent(*_, **__):
    raise RuntimeError('the page does this itself')


_zstd = types.ModuleType('compression.zstd')
_zstd.train_dict = _zstd.compress = _zstd.decompress = _absent
_compression = types.ModuleType('compression')
_compression.zstd = _zstd
sys.modules['compression'], sys.modules['compression.zstd'] = _compression, _zstd
_xxhash = types.ModuleType('xxhash')
_xxhash.xxh3_64_intdigest = lambda data: int(digest(data), 16)
sys.modules['xxhash'] = _xxhash
digest = _absent

import deko3d_glsl  # noqa: E402
import pack_shaders  # noqa: E402
import port_passes  # noqa: E402
import predict  # noqa: E402
import variants  # noqa: E402


def glsl(vulkan, pixel, name, passes):
    """SPIRV-Cross's text of a shader -> [the text as packed, the 4 words of constant bits it tests]: game_shaders.py's glsl, then
    pack_shaders.py's read_text; [.., .., the constant registers it reads] (predict.py)."""
    stage = 'frag' if pixel else 'vert'
    text, _ = deko3d_glsl.convert(vulkan, stage, deko3d_glsl.DEFAULT_UBO_MAP, 'handle')
    if passes:
        text = port_passes.optimise(text, passes, stage, name)
    text, bits = pack_shaders.stage_text(text, pixel)
    return [text, bits, sorted(predict.registers(text))]


def facts(spirv):
    """[writes depth / mask / memory, kills, input locations read]"""
    return list(pack_shaders.facts_of(bytes(spirv)))


def open_text(text):
    """A pixel shader's text with its constants open (pack_shaders.py, input_components)."""
    return pack_shaders.run_time_states(text.encode()).decode()


def components(dksh, locations):
    """The input components that text's DKSH reads, as pack_shaders.py's input_components has them; dksh None: whole locations."""
    whole = [sum(15 << i * 4 for i in range(8) if locations >> n * 8 + i & 1) for n in range(3)]
    return whole if dksh is None else [a & b for a, b in zip(pack_shaders.components_read(bytes(dksh)), whole)]


DARK_BITS = port_passes.DARK_BITS
COMPILER = variants.COMPILER_TAG.rstrip(b'\0').decode()

# Where variants.py looks for its three inputs (its ROOT is / here); lib/ur_shaders.js writes them.
ARCHIVE = os.path.join(variants.ROOT, 'UnleashedRecompLib', 'private', 'shader_decompressed.ar')
RECORDED = os.path.join(variants.ROOT, 'UnleashedRecomp', 'gpu', 'cache', 'pipeline_state_cache.h')
LEAN = os.path.join(variants.ROOT, *variants.LEAN_FILE)


class Shaders(variants.Shaders):
    """variants.py's Shaders from the page's own shaders, not from deko3d_shaders.bin."""

    def __init__(self, shaders):  # [[hash, pixel, facts, [components], [bits], specConstantsMask, has early z, ...]]
        self.rows, self.mask, self.early_z = {}, {}, {}
        for h, pixel, facts, components, bits, mask, early, *_ in shaders:
            h = int(h, 16)
            self.rows[h] = (h, 0, 0, 0, 0, 0, 4 if pixel else 0, facts, *components, *bits)
            self.mask[h], self.early_z[h] = mask | bits[0] & port_passes.DARK_BITS, early


def wanted(shaders, dark, score):
    """{hash: [[[constant, value], ...], ...]} as JSON: the variants to compile, for the shaders the page has made.
    shaders: Shaders' rows as JSON, each with its texture slots and its constant registers behind them.
    What variants.py compiles (the port's recorded list, the game's own lists, what runs asked for), with its --dark; then predict.py's
    pipelines from that score up (None: none)."""
    rows = json.loads(shaders)
    s = Shaders(rows)
    w = variants.Wanted(s, False)
    w.dark = variants.dark_forms(dark)
    lists = 0

    def from_lists(w):
        nonlocal lists
        lists = len(variants.from_lists(w, variants.archive()))
    known = predict.recorded(variants.from_list_file, w) + predict.recorded(from_lists, w)
    variants.from_runs(w)
    count = sum(map(len, w.variants.values()))
    if score is not None:
        p = predict.Predictor(s, {int(h, 16): (frozenset(registers), slots) for h, *_, slots, registers in rows})
        p.fit(known)
        for how_sure, pipeline in p.predict():
            if how_sure < score:
                break
            w.add(*pipeline)
    return json.dumps({'pipelines': w.pipelines, 'lists': lists, 'known': count,
                       'variants': {f'{h:016X}': sorted(v) for h, v in sorted(w.variants.items())}})
