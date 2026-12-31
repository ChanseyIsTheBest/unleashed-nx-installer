// unleashed-nx-installer: the port's uam (thirdparty/uam: devkitPro's uam 1.1.0 with the base's patches 1 to 46) for the page's workers.
// The base installer's uam_wasm.cpp with uam's second word of flags (tools/deko3d/variants.py: UAM_BANJO_FLAGS2), which is another one for
// vertex and for pixel shaders.
//
//   ur_uam_init()                                   once per worker
//   ur_uam_compile(stage, flags2, glsl, &size)      stage 0 vertex, 4 fragment; a malloc'd DKSH or null (ur_uam_log())
//   ur_uam_free(p)
//   ur_fnv1a64(data, size, out)                     the key of a variant's text (variants.py, fnv1a64): out[0] its low, out[1] its high half
#include <emscripten/emscripten.h>

#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <string>

#include "uam_api.h"

namespace {
std::string g_log;
}

extern "C" {

EMSCRIPTEN_KEEPALIVE void ur_uam_init() { uam::init(true); }

EMSCRIPTEN_KEEPALIVE uint8_t* ur_uam_compile(int stage, unsigned flags2, const char* glsl, uint32_t* out_size) {
  uam::setBanjoFlags2(flags2);
  const uam::Result r = uam::compile(static_cast<uam::Stage>(stage), glsl);
  g_log = r.log;
  *out_size = 0;
  if (!r.ok || r.dksh.empty()) return nullptr;
  uint8_t* out = static_cast<uint8_t*>(std::malloc(r.dksh.size()));
  if (!out) return nullptr;
  std::memcpy(out, r.dksh.data(), r.dksh.size());
  *out_size = uint32_t(r.dksh.size());
  return out;
}

EMSCRIPTEN_KEEPALIVE const char* ur_uam_log() { return g_log.c_str(); }
EMSCRIPTEN_KEEPALIVE void ur_uam_free(void* p) { std::free(p); }


EMSCRIPTEN_KEEPALIVE void ur_fnv1a64(const uint8_t* data, uint32_t size, uint32_t* out) {
  uint64_t h = 0xcbf29ce484222325ull;
  for (uint32_t i = 0; i < size; ++i) h = (h ^ data[i]) * 0x100000001b3ull;
  out[0] = uint32_t(h);
  out[1] = uint32_t(h >> 32);
}

}  // extern "C"
