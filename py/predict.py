"""unleashed-nx-installer: pipelines that no list leads to, guessed from those that one does: the base's predictor (tools/deko3d_variant_predict.py,
ssasr-nx, 2026-12-02) with this port's constants. Two sources give the pipelines that are known: the port's recorded list
(pipeline_state_cache.h) and the lists of materials in the game's own shader archive (variants.py, from_lists).

What decides a variant here is less than in the base: this port's constants say nothing about the bound textures. A pixel shader's constants come
from the draw's state alone (blending, target, depth, alpha test: STATE below), a vertex shader's from the state and from what the pixel shader reads.

  - A pixel shader gets the states of its 10 nearest known shaders. Near: they read the same constant registers (Jaccard) and texture slots
    (materials of one kind do). A state's score is its share of their votes, each weighted with how near it is. The 8 most common states
    of all are added at a quarter of their share.
  - A vertex shader is paired with every set of inputs that known or guessed pixel shaders ask for and that it writes, the most common first;
    the score is the set's share of those pixel shaders, times the state's.

add() of variants.py's Wanted then makes the variants, in all the forms the renderer picks from.
"""
import collections
import re

NEIGHBOURS, COMMON, SETS = 10, 8, 24
BLOCK = re.compile(r'binding = 1, std140\) uniform \w+\s*\{\s*vec4 _m0\[\d+\];\s*\} (\w+);')


def registers(text):
    """The constant registers a shader's GLSL reads (its first block; the third is the renderer's own)."""
    block = BLOCK.search(text)
    return frozenset(int(n) for n in re.findall(re.escape(block.group(1)) + r'\._m0\[(\d+)u?\]', text)) if block else frozenset()


def recorded(source, wanted):
    """The pipelines (add()'s arguments) that one of variants.py's from_... functions gives."""
    seen, add = [], wanted.add

    def record(*pipeline):
        seen.append(pipeline)
        add(*pipeline)
    wanted.add = record
    try:
        source(wanted)
    finally:
        wanted.add = add
    return seen


class Predictor:
    """shaders: variants.py's Shaders; about: {hash: (the constant registers it reads, its texture slots as bits)}"""

    def __init__(self, shaders, about):
        self.s, self.about = shaders, about
        self.pixel = sorted(h for h in shaders.rows if shaders.stage(h) == 4 and h in about)
        self.vertex = sorted(h for h in shaders.rows if shaders.stage(h) != 4 and h in about)

    def near(self, a, b):
        (ra, ta), (rb, tb) = self.about[a], self.about[b]
        same = len(ra & rb) / max(1, len(ra | rb))
        slots = bin(ta & tb).count('1') / max(1, bin(ta | tb).count('1'))
        return same + 0.5 * (ta == tb) + 0.25 * slots

    def fit(self, pipelines):
        self.states, self.mates = collections.defaultdict(set), collections.defaultdict(set)
        self.alone = collections.Counter()  # vertex shaders without a pixel shader: their states
        for vs, ps, *state in dict.fromkeys(pipelines):
            if vs not in self.about or (ps is not None and ps not in self.about):
                continue
            if ps is None:
                self.alone[tuple(state)] += 1
            else:
                self.states[ps].add(tuple(state))
                self.mates[ps].add(vs)
        count = collections.Counter(state for states in self.states.values() for state in states)
        n = max(1, len(self.states))
        self.common = [(state, 0.25 * c / n) for state, c in sorted(count.items(), key=lambda x: (-x[1], str(x[0])))[:COMMON]]

    def pixel_states(self, ps):
        """{state: score}"""
        near = sorted(((self.near(ps, q), q) for q in self.states if q != ps), reverse=True)[:NEIGHBOURS]
        votes = collections.Counter()
        for weight, q in near:
            for state in self.states[q]:
                votes[state] += weight
        # (The share of the neighbours that have it, not of all votes as in the base: a shader has many states here, and the score of a sure
        # one should not sink with their number.)
        whole = sum(weight for weight, _ in near) or 1.0
        out = {state: v / whole for state, v in votes.items()}
        for state, score in self.common:
            out.setdefault(state, score)
        return out, [q for _, q in near]

    def written(self, vs):
        """The outputs a vertex shader writes, as input components of the pixel shader: pack_shaders.py's bits 1-3."""
        return self.s.bits(vs)[1:4]

    def feeds(self, vs, ps):
        return not any(i & ~o for i, o in zip(self.s.inputs(ps), self.written(vs)))

    def predict(self):
        """[(score, pipeline)], best first; what the sample has is among them with 1."""
        out = {}

        def add(score, *pipeline):
            if score > out.get(pipeline, 0):
                out[pipeline] = score
        for ps in self.pixel:
            states, near = self.pixel_states(ps)
            for state in self.states.get(ps, ()):
                states[state] = 1.0
            mates = self.mates.get(ps) or next((m for m in ([v for v in sorted(self.mates[q]) if self.feeds(v, ps)] for q in near) if m), None) \
                or [v for v in self.vertex if self.feeds(v, ps)][:1]
            for vs in sorted(mates):
                for state, score in states.items():
                    add(score, vs, ps, *state)
        # Vertex shaders with the inputs they can feed.
        sets, example = collections.defaultdict(set), {}
        for ps in self.states:
            sets[tuple(self.s.inputs(ps))].add(ps)
        for vs in self.vertex:
            known = {tuple(self.s.inputs(ps)) for ps, m in self.mates.items() if vs in m}
            fit = sorted(((len(group), inputs) for inputs, group in sets.items() if not any(i & ~o for i, o in zip(inputs, self.written(vs)))), reverse=True)
            total = sum(n for n, _ in fit) or 1
            for n, inputs in fit[:SETS]:
                ps = min(sets[inputs])
                for state in self.states[ps]:
                    add(1.0 if inputs in known else n / total, vs, ps, *state)
            for state in self.alone:
                add(0.25, vs, None, *state)
        return sorted(((score, p) for p, score in out.items()), key=lambda x: (-x[0], str(x[1])))
