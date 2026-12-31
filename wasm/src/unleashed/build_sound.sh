#!/usr/bin/env bash
# wasm/unleashed_sound.mjs + .wasm: sound_wasm.cpp with libopus 1.4 (the port's thirdparty/SDL_mixer/external/opus, unmodified; BSD).
set -eu
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
O=$PORT/thirdparty/SDL_mixer/external/opus
SRC=$(cat "$O"/celt_sources.mk "$O"/silk_sources.mk "$O"/opus_sources.mk | tr -d '\r' | awk '/=/ {on = ($1 ~ /^(CELT_SOURCES|SILK_SOURCES|SILK_SOURCES_FLOAT|OPUS_SOURCES|OPUS_SOURCES_FLOAT)$/)} on && $1 ~ /\.c$/ {print $1}')
mkdir -p "$WORK/opus"
F="-O3 -msimd128 -DOPUS_BUILD -DVAR_ARRAYS -DHAVE_LRINT -DHAVE_LRINTF -include $HERE/opus_version.h -I$O/include -I$O/celt -I$O/silk -I$O/silk/float -I$O"
for f in $SRC; do
  o=$WORK/opus/$(echo "$f" | tr / _).o
  [ "$o" -nt "$O/$f" ] || echo "$f $o"
done | xargs -r -P 4 -L 1 sh -c "emcc $F -c \"$O/\$0\" -o \"\$1\""
em++ -O3 -std=c++20 -msimd128 -fexceptions -I"$O/include" -I"$O/src" -I"$O/celt" -I"$O/silk" "$HERE/sound_wasm.cpp" "$WORK"/opus/*.o -o "$OUT/unleashed_sound.mjs" $MODULE \
  -sEXPORT_NAME=createUnleashedSoundModule -sFILESYSTEM=0 -sSTACK_SIZE=1048576 -sMAXIMUM_MEMORY=4GB -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString
ls -la "$OUT/unleashed_sound.mjs" "$OUT/unleashed_sound.wasm"
