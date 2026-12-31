// unleashed-nx-installer: the game's shaders from the player's files to unleashed_shaders.bin, as the port's native chain makes them
// (tools/deko3d/game_shaders.py): used by the page's worker and by the tests in Node alike.
//   files   { 'default.xex', 'default_patched.xex', 'shader_decompressed.ar' }: bytes (XenosRecomp looks through all three)
//           (the first two are taken out of the object as soon as they have been looked through)
//   start(n)   -> Promise<pool> of n workers that take lib/ur_worker.js's jobs (lib/pool.js, with stop())
//   workers { translate, compile }: how many of them for the two halves (lib/ur_plan.js)
//   tools   { translator (lib/ur_translate.js) } of this thread
//   release { manifest, recorded, lean }: release/'s
import { DICTIONARY_BYTES, shaderFile, shaderPackage, variantPackage } from './ur_package.js';

const LEVEL = 19;  // pack_shaders.py's and variants.py's
const CHUNK = 8;   // variants a job

// Which variants are compiled (py/page.py, wanted). normal: the port's own package. The others add what py/predict.py guesses from a score up
// (test/unleashed/predict_test.py has what each cut finds); most: also the forms for lamps that are off, which the console otherwise
// compiles beside the game while it draws with the lit form.
export const LEVELS = {
  normal: { dark: 'none', score: null },
  more: { dark: 'none', score: 0.3 },
  most: { dark: 'all', score: 0.05 },
};

const byKey = (name) => (a, b) => (a[name] < b[name] ? -1 : a[name] > b[name] ? 1 : 0);

// Runs jobs (functions that return a promise) on the pool; at most a few more than there are workers wait, so that a stop is quick.
async function each(items, pool, signal, run) {
  let next = 0;
  await Promise.all(Array.from({ length: pool.size * 2 }, async () => {
    while (next < items.length) {
      signal?.throwIfAborted();
      const i = next++;
      await run(items[i], i);
    }
  }));
}

// samples: bytes of which at most `most` bytes are taken, spread over all of them (training over everything takes minutes).
function spread(samples, most) {
  const total = samples.reduce((n, s) => n + s.length, 0), out = [];
  let taken = 0, seen = 0;
  for (const s of samples) {
    seen += s.length;
    if (total <= most || taken + s.length <= (most * seen) / total) { out.push(s); taken += s.length; }
  }
  return out;
}

async function compressAll(items, bytesOf, dictionary, pool, signal, progress) {
  await pool.broadcast({ op: 'dictionary', dictionary, level: LEVEL });
  const groups = [];
  for (let i = 0; i < items.length; i += CHUNK) groups.push(items.slice(i, i + CHUNK));
  let done = 0;
  await each(groups, pool, signal, async (group) => {
    const { frames, error } = await pool.run({ op: 'compress', list: group.map(bytesOf) });
    if (error) throw new Error(error);
    group.forEach((item, i) => { item.frame = frames[i]; });
    progress((done += group.length) / items.length);
  });
}

// What py/page.py's wanted takes of each shader.
const early = new TextEncoder().encode('SPIRV_CROSS_CONSTANT_ID_909');
const has = (text, word) => {
  for (let at = text.indexOf(word[0]); at !== -1; at = text.indexOf(word[0], at + 1)) if (word.every((c, i) => text[at + i] === c)) return true;
  return false;
};
const rowsOf = (shaders) => shaders.map((s) => [s.hash, s.pixel, s.facts, s.components, s.bits, s.row[0], has(s.glsl, early), s.row[4], s.registers]);

// progress(step, fraction): step 'shaders' | 'variants' | 'pack'. variantsOf(shaders, wanted) may leave variants out (coverage).
// Returns { file, shaders, variants, failed: [text], wanted }.
export async function makeShaderFile({ files, start, tools, release, workers, signal, progress = () => {}, log = () => {}, level = LEVELS.normal, choose = (w) => w.variants }) {
  const { translator } = tools, { manifest } = release;
  translator.clear();
  let count = 0;
  for (const name of ['default.xex', 'default_patched.xex', 'shader_decompressed.ar']) count = translator.scan(files[name]);
  if (count !== manifest.shaders) throw new Error(`the game's files hold ${count} shaders, not ${manifest.shaders}`);
  const containers = Array.from({ length: count }, (_, i) => translator.container(i));
  translator.clear();
  delete files['default.xex'];
  delete files['default_patched.xex'];

  let pool = await start(workers.translate), wanted;
  const shaders = [];
  const ask = async (job) => { const answer = await pool.run(job); if (answer.error) throw new Error(answer.error); return answer; };
  try {
    let done = 0;
    await each(containers, pool, signal, async ({ hash, data }) => {
      const { shader, error } = await pool.run({ op: 'shader', container: data, passes: manifest.passes });
      if (error) throw new Error(`shader ${hash}: ${error}`);  // Every one of them is needed: without it a draw is missing.
      shaders.push(shader);
      progress('shaders', ++done / count);
    });
    shaders.sort(byKey('hash'));
    log(`${shaders.length} shaders translated`);
    wanted = (await ask({ op: 'wanted', files: { archive: files['shader_decompressed.ar'], recorded: release.recorded, lean: release.lean }, shaders: rowsOf(shaders), level })).wanted;
  } finally {
    pool.stop();  // (Python and DXC keep a lot of memory.)
  }
  const chosen = choose(wanted);
  const jobs = [];
  for (const s of shaders) for (let list = chosen[s.hash] ?? [], i = 0; i < list.length; i += CHUNK) jobs.push({ s, list: list.slice(i, i + CHUNK) });
  const total = jobs.reduce((n, j) => n + j.list.length, 0);
  log(`${total} variants to compile: ${wanted.known} from the lists, ${total - wanted.known} guessed`);
  pool = await start(workers.compile);
  try {
    const variants = new Map(), failed = [];
    let done = 0;
    await each(jobs, pool, signal, async ({ s, list }) => {
      const { made, error } = await pool.run({ op: 'variants', hash: s.hash, pixel: s.pixel, glsl: s.glsl, components: s.components, list });
      if (error) throw new Error(error);
      for (const v of made) if (v.error) failed.push(v.error); else variants.set(v.key, { key: v.key, dksh: v.dksh, size: v.dksh.length });
      progress('variants', (done += list.length) / total);
    });
    log(`${variants.size} variants compiled, ${failed.length} failed`);

    // As pack_shaders.py: the dictionary from every fourth shader's start and middle.
    const samples = shaders.filter((_, i) => i % 4 === 0).flatMap(({ glsl: g }) => [0, Math.max(0, (g.length >> 1) - 8192)].map((k) => g.slice(k, k + 16384)));
    const train = async (list) => (await ask({ op: 'train', samples: list, capacity: DICTIONARY_BYTES })).dictionary;
    const textDictionary = await train(samples) ?? new Uint8Array(0);
    progress('pack', 0.05);
    const part = (from, to) => (f) => progress('pack', from + (to - from) * f);
    await compressAll(shaders, (s) => s.glsl, textDictionary, pool, signal, part(0.05, 0.6));
    const list = [...variants.values()].sort(byKey('key'));
    const codeDictionary = (list.length > 200 && await train(spread(list.map((v) => v.dksh), 24 << 20))) || new Uint8Array(0);
    await compressAll(list, (v) => v.dksh, codeDictionary, pool, signal, part(0.65, 0.98));

    const file = shaderFile({
      shaders, shadersBin: shaderPackage(shaders.map((s) => ({ ...s, glslBytes: s.glsl.length })), textDictionary),
      variantsBin: variantPackage(list, codeDictionary), compiler: manifest.compiler, chain: manifest.chain, darkBits: manifest.darkBits,
      digest: (bytes) => translator.digest(bytes),
    });
    progress('pack', 1);
    return { file, shaders: shaders.length, variants: list.length, failed, wanted, made: shaders };
  } finally {
    pool.stop();
  }
}
