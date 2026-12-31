# unleashed-nx-installer

**https://chanseyisthebest.github.io/unleashed-nx-installer/**

The web installer for [UnleashedRecomp-NX](https://github.com/ChanseyIsTheBest/UnleashedRecomp-NX), the Nintendo Switch port of [Unleashed Recompiled](https://github.com/hedge-dev/UnleashedRecomp). One static page: the player chooses their own
copy of Sonic Unleashed for the Xbox 360, and the page makes the folder for the SD card from it, in the browser. No file of the player's is sent anywhere, and nothing of
the game is in this repository.

- **The game is checked.** Disc image, Xbox 360 packages or extracted folders, for the game, its title update and the six adventure packs, as the port's own installer
  takes them. Every file is compared with the port's own list of check sums (`release/files.json`), before anything is written and again while it is copied.
- **The shaders** are made from the player's files with the port's own tools: its XenosRecomp as WebAssembly, its Python passes unchanged in Pyodide, its uam as
  WebAssembly. The result is `unleashed_shaders.bin` beside a program that has no shader of the game in it (`UNLEASHED_RECOMP_SWITCH_EXTERNAL_SHADERS`; the port's
  `docs/SWITCH-DEKO3D.md`).
- **Movies** become H.265 (`NAME.sfd.hevc.lz4b`; needs the browser's hardware encoder, Chrome or Edge) with their sound as Opus in stereo (5.1 folded as the port folds it),
  **music and voices** Opus (`NAME.csb.adxo`, `NAME.cpk.adxo`), and the two files of zeros in the packs `NAME.dmy.lz4b`. The formats are the port's own (`tools/media`, `UnleashedRecomp/media`). The result has the smaller files only, never the
  originals beside them: about 7.4 GB from a game of 9.9 GB with all packs. The movies alone can be kept as they are ("Keep the original movies": copied, 1.4 GB more; a
  smaller one from an earlier run then goes from the folder, for the game would play that). A browser without an H.265 encoder can only do that. The player keeps their own copy of the game. When one file
  cannot be converted, the run ends with its name, and nothing counts as finished. The game's archives are never touched, nor the 150 sound files that hold no ADX.
- **Output**: straight to a folder (Chrome, Edge) or a zip (every browser). A file is there whole or not at all; until everything is, `INSTALL-NOT-FINISHED.txt` lies in the
  folder, and the files that tell the port that the game is there come last. Choosing the same folder again keeps the copied files that are right and makes the converted
  ones once more. Originals that lie in the folder from an earlier time are the player's: they are named at the end, not deleted.

## What is where

| | |
|---|---|
| `index.html`, `app.js`, `worker.js`, `sw.js` | the page, the job behind it, the download |
| `ur_shader_worker.js`, `ur_file_worker.js` | the workers for shaders and for files |
| `lib/ur_sources.js`, `ur_xcontent.js`, `xiso.js` | what the player chose: folders, packages (STFS, SVOD), disc images |
| `lib/ur_install.js`, `ur_target.js`, `ur_convert.js` | check and install; folder and zip; one file read, hashed and made smaller |
| `lib/ur_shaders.js`, `ur_chain.js`, `ur_translate.js`, `ur_spirv.js`, `ur_py.js`, `ur_uam.js`, `ur_zstd.js`, `ur_package.js` | the shader chain |
| `lib/ur_movie.js`, `ur_sound.js`, `ur_blocks.js` | the media formats |
| `py/` | the port's shader tools (copies), `page.py` (what the page calls), `predict.py` (the variant predictor) |
| `release/` | what comes from the port: the check sums, the recorded pipelines, the numbers the program expects; and the program itself (its source code: [UnleashedRecomp-NX](https://github.com/ChanseyIsTheBest/UnleashedRecomp-NX/tree/2.0.0)) |

## Memory

The page is made for a computer with 8 GB. `lib/ur_plan.js` says how many workers it starts: two movies and two sounds at a time, or one and one when the browser reports 4 GB or fewer than
8 cores. Nothing big is held as a whole: files are read 8 MB at a time and their buffers given back at once, the encoded pictures of a movie wait in a file of the browser's own on
this computer (`lib/ur_scratch.js`; up to 1.5 GB for two of the big movies, gone afterwards), the sound module works block by block, and a worker ends after each movie, because
WebAssembly's memory never shrinks. While there are movies to make one worker translates shaders, else two; up to six compile them afterwards.

Measured on 30 December 2026 in Chrome, all its processes together (0.4 to 0.5 GB of it are Chrome's own), at most:

| | |
|---|---|
| the biggest movie (716 MB) and four sounds | 1.55 GB |
| two movies (234 and 118 MB) and four sounds, as with 8 cores and 8 GB | 1.66 GB |
| the same beside six compiling workers | 1.21 GB |
| no movies: four sounds at a time and two translating workers | 1.64 GB |
| a small movie and two sounds, as with 4 cores and 4 GB, the whole of the shaders | 1.30 GB |

Before that work a complete run held 4.2 GB. The biggest movie beside another one has not been measured. `browser_run.mjs` watches the memory and ends its Chrome above 2.5 GB.

## Keeping it with the port

`python tools/sync_from_port.py <port> [<a port tree with its submodules>]` copies the port's shader tools and lists; `--check` says whether they are current. When
XenosRecomp, uam, x_decompress, XenonUtils or SDL_mixer's Opus change in the port, build the WebAssembly again: `wasm/src/unleashed/build_*.sh` (see `env.sh`).

`python tools/make_release.py --nro <UnleashedRecomp.nro> --version <version>` puts the program into `release/`. It must be built with `EXTERNAL_SHADERS=1` from the same shader
tools: a number made from their sources is in both, and the tool compares it, as the program does with the file at every start.

The page needs nothing but a static web server with `.mjs` and `.wasm` types: `python serve.py 8765`.

## Shader variants

A shader is compiled once for every set of constants it is drawn with. What the port's recorded list and the material lists in the game's own archive lead to is 10,111
variants: "Normal", the same set as the port's own package. `py/predict.py` guesses more, after the renut ultimate base's predictor: an unseen pixel shader gets the draw
states of the shaders nearest to it. `python test/unleashed/predict_test.py <port>` measures it:

- With a fifth of the pixel shaders taken out of both lists, five times over, 99 % of their variants are found at a score of 0.2 to 0.7, with 1 to 11 % more variants.
- The recorded list by itself: 319 of its 389 variants follow from the game's lists without a guess, 352 with every guess. 95 % is out of reach: what is left are menu and
  film states that no list of the game has, and bicubic light maps, which are off on the Switch. The recorded list is always used, so nothing of that is missing.
- "More" (score 0.3) has 10,333, "Most" (0.05, and the forms for black lights) 32,763.

## Tests

In `test/unleashed`; they need the player's files and are for the PC they are on. `shader_file_node.mjs`, `compare_shaders.py` and `compare_file.py` (the shaders against the port's native
tools), `levels_node.mjs`, `predict_test.py`, `packages.sh` and `packages_node.mjs` (the readers against the port's C++ ones), `sound_node.mjs`, `movie_node.mjs`, `install_node.mjs`
(the whole install in Node, with a full disk, a damaged file, a conversion that fails and a stop), `browser_run.mjs` (the page itself in headless Chrome, also with an
encoder that breaks and without one).

GPL-3.0; [NOTICES.md](NOTICES.md) names everyone whose work is in it.
