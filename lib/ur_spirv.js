// unleashed-nx-installer: DXC's -fvk-invert-y taken back in the SPIR-V. The page's DXC has fixed arguments (that one for every vertex shader);
// the port compiles for deko3d without it. The flag puts, before the store to gl_Position,
//     %y = OpCompositeExtract %float %p 1      %n = OpFNegate %float %y      %q = OpCompositeInsert %v4float %n %p 1
// and stores %q. Here %p is stored instead and the three go when nothing else uses them, as if the flag had not been given.
// (lib/chain.js undoes it in SPIRV-Cross's text, which knows only some of the forms that text takes.)
// What XenosRecomp strips on its way through smol-v (smolv.cpp, smolv_OpDebugInfo): names, sources, lines.
const DEBUG = new Set([2, 3, 4, 5, 6, 7, 8, 317, 330]);

export function stripDebug(bytes) {
  const words = new Uint32Array(bytes.slice().buffer);
  if (words[0] !== 0x07230203) throw new Error('not SPIR-V');
  let to = 5;
  for (let at = 5; at < words.length;) {
    const n = words[at] >>> 16;
    if (!n || at + n > words.length) throw new Error('broken SPIR-V');
    if (!DEBUG.has(words[at] & 0xffff)) { words.copyWithin(to, at, at + n); to += n; }
    at += n;
  }
  return new Uint8Array(words.buffer.slice(0, to * 4));
}

const DECORATE = 71, STORE = 62, EXTRACT = 81, INSERT = 82, NEGATE = 127, CONSTANT = 43, NAME = 5, MEMBER_NAME = 6;

export function undoInvertY(bytes) {
  const words = new Uint32Array(bytes.slice().buffer);
  if (words[0] !== 0x07230203) throw new Error('not SPIR-V');
  const code = [];  // { at, n, op }
  for (let at = 5; at < words.length;) {
    const n = words[at] >>> 16;
    if (!n || at + n > words.length) throw new Error('broken SPIR-V');
    code.push({ at, n, op: words[at] & 0xffff });
    at += n;
  }
  const position = new Set(code.filter((c) => c.op === DECORATE && c.n === 4 && words[c.at + 2] === 11 && words[c.at + 3] === 0).map((c) => words[c.at + 1]));
  if (position.size !== 1) throw new Error('the vertex shader has no position');
  const made = new Map();
  for (const c of code) if (c.op === EXTRACT || c.op === INSERT || c.op === NEGATE || c.op === CONSTANT) made.set(words[c.at + 2], c);
  // Whether an id is used by anything (not its name or decoration). An operand that is a number can look like an id: then the
  // instruction stays, which changes nothing in what the shader does.
  const used = (id, gone) => code.some((c) => !gone.has(c) && c.op !== NAME && c.op !== MEMBER_NAME && c.op !== DECORATE && c !== made.get(id) &&
    words.subarray(c.at + 1, c.at + c.n).includes(id));
  const gone = new Set();
  let stores = 0;
  for (const c of code) {
    if (c.op !== STORE || !position.has(words[c.at + 1])) continue;
    stores++;
    const insert = made.get(words[c.at + 2]);
    if (!insert || insert.op !== INSERT || insert.n !== 6 || words[insert.at + 5] !== 1) throw new Error('the vertex shader has no y flip where DXC puts it');
    const from = words[insert.at + 4], negate = made.get(words[insert.at + 3]);
    // (A position whose y is a constant: DXC has worked the negation out, "_65.y = -0.0". The constant stays in the file, unused.)
    const constant = negate?.op === CONSTANT;
    if (!constant && negate?.op !== NEGATE) throw new Error('the vertex shader has no y flip where DXC puts it');
    const extract = constant ? null : made.get(words[negate.at + 3]);
    // (SPIR-V's optimiser may take y from where the position got it, not from the position.)
    words[c.at + 2] = from;
    if (!used(words[insert.at + 2], gone)) gone.add(insert);
    if (!constant && !used(words[negate.at + 2], gone)) gone.add(negate);
    if (extract?.op === EXTRACT && words[extract.at + 3] === from && !used(words[extract.at + 2], gone)) gone.add(extract);
  }
  if (!stores) throw new Error('the vertex shader never writes its position');
  const lost = new Set([...gone].map((c) => words[c.at + 2]));
  const out = [words.subarray(0, 5)];
  for (const c of code) {
    if (gone.has(c) || ((c.op === NAME || c.op === DECORATE) && lost.has(words[c.at + 1]))) continue;
    out.push(words.subarray(c.at, c.at + c.n));
  }
  const result = new Uint32Array(out.reduce((n, w) => n + w.length, 0));
  let at = 0;
  for (const w of out) { result.set(w, at); at += w.length; }
  return new Uint8Array(result.buffer);
}
