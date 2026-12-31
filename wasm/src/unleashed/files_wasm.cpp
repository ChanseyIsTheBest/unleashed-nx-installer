// unleashed-nx-installer: what the page does to the game's files before the shaders, with the port's own code, unmodified:
//   uf_hash_*    XXH3, 64 bits, in pieces (the checksums of UnleashedRecomp/install/hashes)
//   uf_patch     game/default.xex and update/default.xexp to patched/default.xex (XenonUtils' XexPatcher, as install/installer.cpp does it)
//   uf_unpack    game/shader.ar to its plain form (tools/x_decompress), for the shaders
#include <emscripten/emscripten.h>

#include <algorithm>
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <vector>

#include <mspack.h>
#include <lzx.h>

#define XXH_INLINE_ALL
#include <xxhash.h>

#include "xex_patcher.h"

namespace unpacker {
#define main x_decompress_main
#include <x_decompress.cpp>
#undef main
}  // namespace unpacker

static XXH3_state_t *g_hash;
static std::vector<uint8_t> g_out;

extern "C" {
EMSCRIPTEN_KEEPALIVE void *uf_malloc(size_t n) { return malloc(n ? n : 1); }
EMSCRIPTEN_KEEPALIVE void uf_free(void *p) { free(p); }

EMSCRIPTEN_KEEPALIVE void uf_hash_start() {
  if (!g_hash) g_hash = XXH3_createState();
  XXH3_64bits_reset(g_hash);
}
EMSCRIPTEN_KEEPALIVE void uf_hash_add(const void *p, size_t n) { XXH3_64bits_update(g_hash, p, n); }
// 16 hex digits, for JavaScript.
EMSCRIPTEN_KEEPALIVE const char *uf_hash_end() {
  static char text[17];
  snprintf(text, sizeof text, "%016llx", (unsigned long long)XXH3_64bits_digest(g_hash));
  return text;
}

// 0, or XexPatcher::Result; the patched file is uf_out(), uf_out_size().
EMSCRIPTEN_KEEPALIVE int uf_patch(const uint8_t *xex, size_t xexSize, const uint8_t *patch, size_t patchSize) {
  g_out.clear();
  return int(XexPatcher::apply(xex, xexSize, patch, patchSize, g_out, false));
}

// The file /in (MEMFS) unpacked: 0, or not. The result is uf_out(), uf_out_size().
EMSCRIPTEN_KEEPALIVE int uf_unpack() {
  char name[] = "x_decompress", in[] = "/in", out[] = "/out";
  char *argv[] = {name, in, out, nullptr};
  if (unpacker::x_decompress_main(3, argv)) return 1;
  g_out = unpacker::readAllBytes(out);
  remove(in);
  remove(out);
  return g_out.empty();
}

EMSCRIPTEN_KEEPALIVE const uint8_t *uf_out() { return g_out.data(); }
EMSCRIPTEN_KEEPALIVE size_t uf_out_size() { return g_out.size(); }
EMSCRIPTEN_KEEPALIVE void uf_done() { g_out = {}; }
}
