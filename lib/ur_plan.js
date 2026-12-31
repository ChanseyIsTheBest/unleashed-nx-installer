// unleashed-nx-installer: how many workers the page starts. The computers it is made for have 8 GB, and the browser may not take more than a part of that: about 1.5 GB in
// all, Chrome's own 400 to 500 MB with it (README.md, "Memory", has what was measured). A worker that translates shaders holds 330 MB (Python, DXC, the Switch's compiler, the two
// translators, their machine code), one that only compiles or packs them 70 to 100 MB, a movie 100 to 150 MB (its encoded pictures wait on the disk, lib/ur_scratch.js), a sound up
// to 170 MB. `translate` counts when there are no movies to make: with movies it is one (lib/ur_install.js).
// The page counts once (app.js) and tells its worker.
//   cores     navigator.hardwareConcurrency
//   memory    navigator.deviceMemory: GB, 8 for everything above in most versions of Chrome
export function plan({ cores = 4, memory = 8 }) {
  const free = Math.max(1, cores - (cores >= 8 ? 2 : 1)), big = memory > 4 && cores >= 8;  // (a little of the processor stays free, so that the computer can be used meanwhile)
  const movies = big ? 2 : 1, sounds = big ? 2 : 1, rest = Math.max(1, free - movies - sounds);
  return { movies, files: movies + sounds, translate: Math.min(rest, big ? 2 : 1), compile: Math.min(rest, big ? 6 : 2) };
}

// A worker whose WebAssembly has grown past this is ended after its job, and a new one takes its place: such memory never shrinks again.
export const WORN_BYTES = 400 << 20;
