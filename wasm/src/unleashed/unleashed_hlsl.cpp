// unleashed-nx-installer: Unleashed Recompiled's shader translator (tools/XenosRecomp of the port, with the port's patches) for the
// page. Its main.cpp also compiles (DXC) and packs; the page runs DXC as a module of its own, so this only finds the shaders in a
// file and translates them. The scan, the hash and the numbers are main.cpp's, line for line.
//
//   xr_include(text, size)      shader_common.h, once
//   xr_scan(data, size) -> n    the shaders found in one file (kept once each); n: how many there are now in all
//   xr_clear()                  forgets them
//   xr_data(i), xr_data_size(i) the container itself
//   xr_hash(i) -> text          16 upper-case hex digits; the shaders are sorted by hash
//   xr_translate(i) -> 1 / 0    then xr_text(), xr_text_size(), xr_pixel(), xr_row() ("a b c d e", the renderer's table), xr_error()
//   xr_digest(data, size) -> text    XXH3 64 of some bytes, 16 upper-case hex digits
#include "shader.h"
#include "shader_recompiler.h"
#include "shader_common.h"

#include <emscripten/emscripten.h>

#include <cstdlib>
#include <stdexcept>
#include <vector>

namespace
{
    std::string g_include, g_row, g_error, g_digest;
    std::map<XXH64_hash_t, std::vector<uint8_t>> g_shaders;
    ShaderRecompiler g_recompiler;

    std::map<XXH64_hash_t, std::vector<uint8_t>>::iterator At(int i)
    {
        auto it = g_shaders.begin();
        std::advance(it, i);
        return it;
    }
}

extern "C"
{
    EMSCRIPTEN_KEEPALIVE void* xr_malloc(size_t n) { return malloc(n); }
    EMSCRIPTEN_KEEPALIVE void xr_free(void* p) { free(p); }

    EMSCRIPTEN_KEEPALIVE void xr_include(const char* text, size_t size) { g_include.assign(text, size); }

    EMSCRIPTEN_KEEPALIVE int xr_scan(const uint8_t* fileData, size_t fileSize)
    {
        for (size_t i = 0; fileSize > sizeof(ShaderContainer) && i < fileSize - sizeof(ShaderContainer) - 1;)
        {
            auto shaderContainer = reinterpret_cast<const ShaderContainer*>(fileData + i);
            const uint32_t virtualSize = shaderContainer->virtualSize, physicalSize = shaderContainer->physicalSize;
            // (main.cpp adds them in 64 bits; size_t has 32 here.)
            const uint64_t dataSize = uint64_t(virtualSize) + physicalSize;

            if ((shaderContainer->flags & 0xFFFFFF00) == 0x102A1100 &&
                dataSize <= (fileSize - i) &&
                shaderContainer->field1C == 0 &&
                shaderContainer->field20 == 0)
            {
                const XXH64_hash_t hash = XXH3_64bits(shaderContainer, size_t(dataSize));
                g_shaders.try_emplace(hash, fileData + i, fileData + i + dataSize);
                i += size_t(dataSize);
            }
            else
            {
                i += sizeof(uint32_t);
            }
        }
        return int(g_shaders.size());
    }

    EMSCRIPTEN_KEEPALIVE void xr_clear() { g_shaders.clear(); }
    EMSCRIPTEN_KEEPALIVE const uint8_t* xr_data(int i) { return At(i)->second.data(); }
    EMSCRIPTEN_KEEPALIVE size_t xr_data_size(int i) { return At(i)->second.size(); }

    EMSCRIPTEN_KEEPALIVE const char* xr_digest(const uint8_t* data, size_t size)
    {
        g_digest = fmt::format("{:016X}", XXH3_64bits(data, size));
        return g_digest.c_str();
    }

    EMSCRIPTEN_KEEPALIVE const char* xr_hash(int i)
    {
        g_digest = fmt::format("{:016X}", At(i)->first);
        return g_digest.c_str();
    }

    EMSCRIPTEN_KEEPALIVE int xr_translate(int i)
    {
        g_error.clear();
        try
        {
            g_recompiler = {};
            g_recompiler.recompile(At(i)->second.data(), g_include);
        }
        catch (const std::exception& e)
        {
            g_error = e.what();
            return 0;
        }
        const ShaderRecompiler& r = g_recompiler;
        const uint32_t registers = r.float4RelativeAccess ? (r.isPixelShader ? 224 : 256) : r.float4ConstantRegisters;
        const uint32_t flags = (r.positionPassThrough ? SHADER_FLAG_POSITION_PASS_THROUGH : 0) |
            (r.hasKill ? SHADER_FLAG_PIXEL_KILL : 0) |
            (r.texcoordPassThrough ? SHADER_FLAG_TEXCOORD_PASS_THROUGH : 0) |
            (r.hasKill ? 0 : r.copyFlags);
        g_row = fmt::format("{} {} {} {} {}", r.specConstantsMask, registers, r.gatherSlots, flags, r.textureSlotsRead);
        return r.out.empty() ? 0 : 1;
    }

    EMSCRIPTEN_KEEPALIVE const char* xr_text() { return g_recompiler.out.data(); }
    EMSCRIPTEN_KEEPALIVE size_t xr_text_size() { return g_recompiler.out.size(); }
    EMSCRIPTEN_KEEPALIVE int xr_pixel() { return g_recompiler.isPixelShader ? 1 : 0; }
    EMSCRIPTEN_KEEPALIVE const char* xr_row() { return g_row.c_str(); }
    EMSCRIPTEN_KEEPALIVE const char* xr_error() { return g_error.c_str(); }
}
