#!/usr/bin/env python3
"""How much py/predict.py finds by itself, and the score cuts for the page's levels.

    python test/unleashed/predict_test.py <a port tree with the native packages> [--dark none|all]

Three questions, each as a curve: the variants needed (in all, those of the sample included) for a share of the ones that were kept from the predictor.
  recorded   the game's own lists as the sample, the port's recorded list (pipeline_state_cache.h) as the truth
  folds      both as the sample, but a fifth of the pixel shaders taken out with everything about them, five times over
  tenths     the same with a tenth of the recorded pipelines taken out, ten times over: the sum of the ten
  asked      both as the sample, the variants that runs of the port asked for and that no list leads to (variants.py, ASKED) as the truth
"""
import argparse
import os
import random
import re
import sys

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument('port')
ap.add_argument('--dark', default='none')
a = ap.parse_args()
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(a.port, 'tools', 'deko3d'), os.path.join(HERE, '..', '..', 'py')]
import predict  # noqa: E402
import variants  # noqa: E402

s = variants.Shaders()
table = open(os.path.join(a.port, 'UnleashedRecompLib', 'shader', 'shader_cache_deko3d.cpp')).read()
slots = {int(h, 16): int(rest.split(',')[4]) for h, rest in re.findall(r'\{ (0x\w+), ([\d, ]+) \}', table)}
about = {h: (predict.registers(s.glsl(h).decode()), slots[h]) for h in s.rows}


def wanted():
    w = variants.Wanted(s, False)
    w.dark = variants.dark_forms(a.dark)
    return w


def flat(w):
    return {(h, c) for h, forms in w.variants.items() for c in forms}


def variants_of(pipelines):
    w = wanted()
    for p in pipelines:
        w.add(*p)
    return flat(w)


recorded = predict.recorded(variants.from_list_file, wanted())
listed = predict.recorded(lambda w: variants.from_lists(w, variants.archive()), wanted())
print(f'{len(set(recorded))} recorded pipelines, {len(variants_of(recorded))} variants; the game\'s lists: {len(set(listed))} pipelines, {len(variants_of(listed))} variants')


def curve(name, sample, truth, shares=(0.80, 0.90, 0.95, 0.99, 1.0)):
    p = predict.Predictor(s, about)
    p.fit(sample)
    have, first = variants_of(sample), None
    truth = truth - have
    guessed = p.predict()
    found, made, w, at = 0, set(have), wanted(), {}
    for score, pipeline in guessed:
        w.variants.clear()
        w.add(*pipeline)
        new = flat(w) - made
        made |= new
        found += len(new & truth)
        for share in shares:
            if share not in at and found >= share * len(truth) - 1e-9:
                at[share] = (len(made), score)
    print(f'{name}: the sample has {len(have)} variants; {len(truth)} to find, {found} found among all {len(made)}'
          + ''.join(f'; {share:.0%} at {n} (score {score:.4f})' for share, (n, score) in at.items()))
    return truth - made, made


everything = variants_of(recorded)
print(f'recorded ones that the game\'s lists give without any guess: {len(everything & variants_of(listed))} of {len(everything)}')
left, _ = curve('recorded', listed, everything)
for h, c in sorted(left)[:40]:
    print(f'   not found: {h:016X} stage {s.stage(h)} {c}')
both = [*recorded, *listed]
pixel = sorted({p[1] for p in both if p[1] is not None})
random.Random(1).shuffle(pixel)
for k in range(5):
    out = set(pixel[k::5])
    curve(f'folds {k + 1}', [p for p in both if p[1] not in out], {v for v in variants_of([p for p in both if p[1] in out]) if v[0] in out})
rows = sorted(set(recorded), key=str)
random.Random(2).shuffle(rows)
known = variants_of(listed)
cuts = (1.0, 0.5, 0.3, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.001, 0)
to_find, found, need = 0, dict.fromkeys(cuts, 0), dict.fromkeys(cuts, 0)
for k in range(10):
    kept = [p for i, p in enumerate(rows) if i % 10 != k]
    have = variants_of(kept) | known
    truth = variants_of(rows[k::10]) - have
    p = predict.Predictor(s, about)
    p.fit([*kept, *listed])
    guessed = p.predict()
    to_find += len(truth)
    for cut in cuts:
        got = variants_of([q for score, q in guessed if score >= cut])
        found[cut] += len(got & truth)
        need[cut] = max(need[cut], len(got | have))
print(f'tenths: {to_find} to find;', ', '.join(f'score {c}: {found[c]} ({need[c]} variants)' for c in cuts))
w = wanted()
variants.from_runs(w)
curve('asked', both, flat(w), (0.5, 0.8, 1.0))
p = predict.Predictor(s, about)
p.fit(both)
guessed, sure = p.predict(), variants_of(both)
for cut in cuts:
    got = variants_of([q for score, q in guessed if score >= cut]) | sure
    print(f'level with score {cut}: {len(got)} variants ({len(got) - len(sure)} guessed)')
