#!/usr/bin/env bash
# wasm/unleashed_uam.mjs + .wasm: the port's uam (thirdparty/uam) behind uam_wasm.cpp, as the base installer's wasm/src/uam builds its own.
set -eu
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
UAM=$PORT/thirdparty/uam
emcmake cmake -G Ninja -S "$UAM" -B "$WORK/uam" -DCMAKE_BUILD_TYPE=Release "-DCMAKE_C_FLAGS=-DPIPE_ARCH_LITTLE_ENDIAN" "-DCMAKE_CXX_FLAGS=-DPIPE_ARCH_LITTLE_ENDIAN" >/dev/null
cmake --build "$WORK/uam" --target uamlib -j "${JOBS:-4}"
em++ -std=c++17 -O2 -I"$UAM" "$HERE/uam_wasm.cpp" "$WORK/uam/libuamlib.a" -o "$OUT/unleashed_uam.mjs" $MODULE -sEXPORT_NAME=createUnleashedUamModule \
  -sINITIAL_MEMORY=24MB -sSTACK_SIZE=8MB -sEXPORTED_FUNCTIONS=_ur_uam_init,_ur_uam_compile,_ur_uam_log,_ur_uam_free,_ur_fnv1a64,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=UTF8ToString,HEAPU8,HEAPU32
ls -la "$OUT/unleashed_uam.mjs" "$OUT/unleashed_uam.wasm"
