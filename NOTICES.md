# Third-party notices

unleashed-nx-installer is made from [renut_nx_ultimate_installer](https://github.com/ChanseyIsTheBest/renut_nx_ultimate_installer) (GPL-3.0), itself built from kameo-nx-installer, rr6-nx-installer and
katamari-nx-installer on [renut-nx-webinstaller](https://github.com/ChanseyIsTheBest/renut-nx-webinstaller).

| Component | Where | License |
|---|---|---|
| [Unleashed Recompiled](https://github.com/hedge-dev/UnleashedRecomp) by hedge-dev (Skyth, Sajid, Hyper, Darío and the others its README names): the list of the game's files and their check sums, the recorded pipelines, the way its installer reads packages and puts the files in place | `release/files.json`, `release/pipeline_state_cache.h`, `lib/ur_sources.js`, `lib/ur_xcontent.js` | GPL-3.0 |
| The Switch port of it, by NaGaa95 and others, and its deko3d renderer: the shader tools, run unchanged in Pyodide, and the formats of the shader file, the movies and the sounds | `py/`, `release/`, `lib/ur_*.js` | GPL-3.0 |
| [XenosRecomp](https://github.com/hedge-dev/XenosRecomp) by hedge-dev and contributors, in the port's version | `wasm/unleashed_hlsl.*`, `release/shader_common.h` | MIT |
| [XenonRecomp](https://github.com/hedge-dev/XenonRecomp) by hedge-dev and contributors: XenonUtils (the XEX reader and patcher, after [Xenia](https://github.com/xenia-project/xenia)), and x_decompress | `wasm/unleashed_files.*` | MIT; Xenia: BSD-3-Clause |
| [libmspack](https://www.cabextract.org.uk/libmspack/) by Stuart Caie: the LZX decoder; [tiny-AES-c](https://github.com/kokke/tiny-AES-c) by kokke; [TinySHA1](https://github.com/mohaps/TinySHA1) by SAURAV MOHAPATRA; [simde](https://github.com/simd-everywhere/simde) | `wasm/unleashed_files.*` | LGPL-2.1; Unlicense; MIT-style; MIT |
| [kameo-nx-installer](https://github.com/ChanseyIsTheBest/kameo-nx-installer), [rr6-nx-installer](https://github.com/ChanseyIsTheBest/rr6-nx-installer), [katamari-nx-installer](https://github.com/ChanseyIsTheBest/katamari-nx-installer), [bejeweled3-nx-installer](https://github.com/ChanseyIsTheBest/bejeweled3-nx-installer), [banjo-nx-installer](https://github.com/ChanseyIsTheBest/banjo-nx-installer) and [sa2-nx-installer](https://github.com/ChanseyIsTheBest/sa2-nx-installer) by ChanseyIsTheBest: the page, the zip writer, the disc image reader, the worker pool, the test server; [ssasr-nx-installer](https://github.com/ChanseyIsTheBest/ssasr-nx-installer): the shader predictor's method and the compressed shader package | throughout | GPL-3.0 |
| [culdcept-nx-installer](https://github.com/ChanseyIsTheBest/culdcept-nx-installer) by ChanseyIsTheBest: the method of the movies' and sounds' re-encodes, through rr6-nx-installer (its Sofdec reader and writer) | `lib/ur_movie.js`, `lib/ur_sound.js`, `wasm/src/mpeg1/` | GPL-3.0 |
| [nfsmw-nx-installer](https://github.com/StevensND/nfsmw-nx-installer) by StevensND: the download service worker and the download stream, the zip writer | `sw.js`, `worker.js`, `lib/zip.js` | GPL-3.0 |
| [uam](https://github.com/devkitPro/uam) by fincs (with Mesa's GLSL compiler and the nouveau codegen), with SwitchWakerHD's patches and the renut ports', as the port's `thirdparty/uam` | `wasm/unleashed_uam.*` | uam: zlib License; Mesa: MIT and others (see its sources) |
| [DirectXShaderCompiler](https://github.com/microsoft/DirectXShaderCompiler) v2025.1 with SPIRV-Tools and SPIRV-Headers, and the `dxc_web.cpp` wrapper, as built by nfsmw-nx-installer (from bejeweled3-nx-installer) | `wasm/dxc_web.*` | NCSA (LLVM); SPIRV-Tools: Apache-2.0; SPIRV-Headers: MIT; the wrapper: GPL-3.0 |
| [SPIRV-Cross](https://github.com/KhronosGroup/SPIRV-Cross) (commit `22b22f56`), unmodified | `wasm/spirv_cross.*` | Apache-2.0 |
| [Pyodide](https://pyodide.org) 0.27.7 (CPython 3.12 for WebAssembly), unmodified | `vendor/pyodide/` | Pyodide: MPL-2.0; CPython: PSF License |
| [FFmpeg](https://ffmpeg.org) 4.4: libavcodec's MPEG-1 video decoder and libavutil, built with that decoder only (rr6-nx-installer's build) | `wasm/mpeg1.*` | LGPL-2.1-or-later |
| [Opus](https://opus-codec.org) 1.4 by Xiph.Org, Skype, Octasic, Jean-Marc Valin and others, from the port's SDL_mixer | `wasm/unleashed_sound.*` | BSD-3-Clause |
| [ZXC](https://github.com/hellobertrand/zxc) 0.15.0 by Bertrand Lebonnois: its library, unmodified but for `zxc_driver.c` left out; [rapidhash](https://github.com/Nicoshev/rapidhash) by Nicolas De Carli, bundled with it | `wasm/src/zxc/`, `wasm/zxc.*` | BSD 3-Clause (`wasm/src/zxc/LICENSE`); MIT (`wasm/src/zxc/THIRD_PARTY_NOTICES`) |
| [LZ4](https://github.com/lz4/lz4) 1.10.0 by Yann Collet: `lz4.c`, `lz4.h`, `lz4hc.c`, `lz4hc.h`, unmodified | `wasm/src/lz4/`, `wasm/lz4.*` | BSD 2-Clause (`wasm/src/lz4/LICENSE`) |
| [Zstandard](https://github.com/facebook/zstd) by Meta Platforms, Inc. and affiliates, as the port carries it | `wasm/unleashed_zstd.*` | BSD |
| [xxHash](https://github.com/Cyan4973/xxHash) by Yann Collet and [{fmt}](https://github.com/fmtlib/fmt) by Victor Zverovich and contributors | `wasm/unleashed_hlsl.*`, `wasm/unleashed_files.*` | BSD-2-Clause; MIT |
| [Emscripten](https://emscripten.org) 6.0.11 runtime and the musl libc it links | `wasm/*.mjs`, `wasm/*.wasm` | MIT and NCSA |

`wasm/unleashed_*` is built by `wasm/src/unleashed/build_*.sh` from the port's sources, `wasm/lz4.*`, `wasm/zxc.*` and `wasm/mpeg1.*` by the `build.sh` in their folders under `wasm/src`.

The licenses of the software in the program are listed in the port's repository, with its source code. The game, its name and its artwork are SEGA's; nothing of the game is in this repository. `icon.jpg` is the Switch port's own icon (`UnleashedRecomp/res/switch_icon.jpg`).
