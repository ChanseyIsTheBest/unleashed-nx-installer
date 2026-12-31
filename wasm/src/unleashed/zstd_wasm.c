// unleashed-nx-installer: zstd for the page's shader file (lib/ur_package.js): a dictionary trained as Python's compression.zstd.train_dict
// does it (tools/deko3d/pack_shaders.py, variants.py), frames made with it, and a frame unpacked again as a check.
#include <emscripten/emscripten.h>
#include <stdlib.h>

#include "zdict.h"
#include "zstd.h"

static ZSTD_CCtx *g_cctx;
static ZSTD_DCtx *g_dctx;
static ZSTD_CDict *g_cdict;
static ZSTD_DDict *g_ddict;

EMSCRIPTEN_KEEPALIVE void *zu_malloc(size_t n) { return malloc(n ? n : 1); }
EMSCRIPTEN_KEEPALIVE void zu_free(void *p) { free(p); }
EMSCRIPTEN_KEEPALIVE size_t zu_bound(size_t n) { return ZSTD_compressBound(n); }

// samples: one after another, sizes[count]. The dictionary's bytes, or 0.
EMSCRIPTEN_KEEPALIVE size_t zu_train(void *dict, size_t capacity, const void *samples, const size_t *sizes, unsigned count) {
  const size_t n = ZDICT_trainFromBuffer(dict, capacity, samples, sizes, count);
  return ZDICT_isError(n) ? 0 : n;
}

// The dictionary (size 0: none) and the level of the frames from now on.
EMSCRIPTEN_KEEPALIVE int zu_use(const void *dict, size_t size, int level) {
  if (g_cdict) ZSTD_freeCDict(g_cdict);
  if (g_ddict) ZSTD_freeDDict(g_ddict);
  g_cdict = ZSTD_createCDict(dict, size, level);
  g_ddict = ZSTD_createDDict(dict, size);
  if (!g_cctx) g_cctx = ZSTD_createCCtx();
  if (!g_dctx) g_dctx = ZSTD_createDCtx();
  return g_cdict && g_ddict && g_cctx && g_dctx ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE size_t zu_compress(void *out, size_t capacity, const void *in, size_t n) {
  const size_t r = ZSTD_compress_usingCDict(g_cctx, out, capacity, in, n, g_cdict);
  return ZSTD_isError(r) ? 0 : r;
}

EMSCRIPTEN_KEEPALIVE size_t zu_decompress(void *out, size_t capacity, const void *in, size_t n) {
  const size_t r = ZSTD_decompress_usingDDict(g_dctx, out, capacity, in, n, g_ddict);
  return ZSTD_isError(r) ? 0 : r;
}
