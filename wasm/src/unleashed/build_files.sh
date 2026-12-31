#!/usr/bin/env bash
# wasm/unleashed_files.mjs + .wasm: files_wasm.cpp with the port's XexPatcher, x_decompress, libmspack and xxHash, all unmodified.
set -eu
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
U=$PORT/tools/XenonRecomp/XenonUtils; T=$PORT/tools/XenonRecomp/thirdparty
M=$T/libmspack/libmspack/mspack
I=(-I"$U" -I"$PORT/tools/x_decompress" -I"$T/simde" -I"$M" -I"$T/tiny-AES-c" -I"$T/TinySHA1" -I"$T/xxHash")
for f in "$M/lzxd.c" "$T/tiny-AES-c/aes.c"; do emcc -O3 "${I[@]}" -c "$f" -o "$WORK/files_$(basename "$f" .c).o"; done
em++ -O3 -std=c++20 -fexceptions -msimd128 "${I[@]}" "$HERE/files_wasm.cpp" "$U/xex_patcher.cpp" "$U/memory_mapped_file.cpp" \
  "$WORK/files_lzxd.o" "$WORK/files_aes.o" -o "$OUT/unleashed_files.mjs" $MODULE \
  -sEXPORT_NAME=createUnleashedFilesModule -sEXPORTED_RUNTIME_METHODS=HEAPU8,FS,UTF8ToString
ls -la "$OUT/unleashed_files.mjs" "$OUT/unleashed_files.wasm"
