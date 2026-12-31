# Sourced by the build scripts here: Emscripten on PATH, and the folders.
#   PORT      the port's source tree with its submodules (default: ../nx beside the installer); only read
#   EMSDK     an emsdk folder with Emscripten 6.0.11, needed when em++ is not on PATH; only read
#   EM_CACHE  Emscripten's cache: a copy of the emsdk's own, so that nothing is written there (default: ../installer_work/em_cache)
#   WORK      where objects go (default: ../installer_work/wasm; no spaces)
#   OUT       default: the installer's wasm/
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
INSTALLER=$(cd "$HERE/../../.." && pwd)
PORT=$(cd "${PORT:-$INSTALLER/../nx}" && pwd)
OUT=${OUT:-$INSTALLER/wasm}
WORK=${WORK:-$INSTALLER/../installer_work/wasm}
mkdir -p "$WORK" && WORK=$(cd "$WORK" && pwd)
export EM_CACHE=${EM_CACHE:-$(cd "$INSTALLER/../installer_work/em_cache" && pwd -W 2>/dev/null || pwd)}
if ! command -v em++ >/dev/null 2>&1; then
  EMSDK=${EMSDK:-}
  command -v cygpath >/dev/null 2>&1 && EMSDK=$(cygpath -u "$EMSDK")
  [ -f "$EMSDK/.emscripten" ] || { echo "em++ not found and no emsdk at $EMSDK: set EMSDK" >&2; exit 1; }
  export EM_CONFIG="$EMSDK/.emscripten"
  for d in "$EMSDK"/python/*/ "$EMSDK"/node/*/; do PATH="$d:$PATH"; done
  PATH="$EMSDK/upstream/emscripten:$PATH"
fi
# (uam: cmake and ninja on PATH, or their folder in CMAKE_BIN)
[ -n "${CMAKE_BIN:-}" ] && PATH="$CMAKE_BIN/CMake/bin:$CMAKE_BIN/Ninja:$PATH"
export PATH
# No path of this PC in the files that are made:
PORT_NATIVE=$(cygpath -m "$PORT" 2>/dev/null || echo "$PORT"); HERE_NATIVE=$(cygpath -m "$HERE" 2>/dev/null || echo "$HERE")
MAP="-ffile-prefix-map=$PORT_NATIVE/= -ffile-prefix-map=$PORT/= -ffile-prefix-map=$HERE_NATIVE/= -ffile-prefix-map=$HERE/="
MODULE="$MAP -sEXPORT_ES6=1 -sMODULARIZE=1 -sENVIRONMENT=web,worker,node -sALLOW_MEMORY_GROWTH=1 -sINVOKE_RUN=0 -sEXIT_RUNTIME=0"
echo "em++: $(em++ --version | head -1)"
