#!/usr/bin/env bash
# wasm/unleashed_zstd.mjs + .wasm: zstd 1.5.7 (the port's tools/XenosRecomp/thirdparty/zstd, unmodified) behind zstd_wasm.c.
set -eu
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
Z=$PORT/tools/XenosRecomp/thirdparty/zstd/lib
SRC=()
for f in "$Z"/common/*.c "$Z"/compress/*.c "$Z"/decompress/*.c "$Z"/dictBuilder/*.c; do
  case "$f" in *zstdmt_compress.c) ;; *) SRC+=("$f") ;; esac
done
emcc -O3 -std=c11 -DZSTD_DISABLE_ASM -DZSTD_NO_INTRINSICS -I"$Z" -I"$Z/common" "$HERE/zstd_wasm.c" "${SRC[@]}" -o "$OUT/unleashed_zstd.mjs" $MODULE \
  -sEXPORT_NAME=createUnleashedZstdModule -sFILESYSTEM=0 -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPU32
ls -la "$OUT/unleashed_zstd.mjs" "$OUT/unleashed_zstd.wasm"
