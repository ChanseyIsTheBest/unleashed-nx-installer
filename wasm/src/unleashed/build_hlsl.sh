#!/usr/bin/env bash
# wasm/unleashed_hlsl.mjs + .wasm: the port's shader translator (tools/XenosRecomp, UNLEASHED_RECOMP) behind unleashed_hlsl.cpp.
set -eu
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
X=$PORT/tools/XenosRecomp
em++ -std=c++20 -O2 -I"$X/XenosRecomp" -I"$X/thirdparty/fmt/include" -I"$X/thirdparty/xxHash" -include "$HERE/unleashed_hlsl_pch.h" \
  -Wno-switch -Wno-unused-variable -Wno-null-arithmetic -fms-extensions -DFMT_HEADER_ONLY -DXXH_INLINE_ALL -DUNLEASHED_RECOMP \
  "$HERE/unleashed_hlsl.cpp" "$X/XenosRecomp/shader_recompiler.cpp" -o "$OUT/unleashed_hlsl.mjs" $MODULE \
  -fexceptions -sEXPORT_NAME=createUnleashedHlslModule -sSTACK_SIZE=4MB -sFILESYSTEM=0 -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString
ls -la "$OUT/unleashed_hlsl.mjs" "$OUT/unleashed_hlsl.wasm"
