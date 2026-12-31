// The port's own readers (UnleashedRecomp/install: xcontent_file_system.cpp, iso_file_system.cpp) over a package or a disc image: one line a file, "size XXH3 path",
// to compare with the page's (test/unleashed/packages_node.mjs). Built on the PC by test/unleashed/packages.sh.
#include <algorithm>
#include <cstdio>

#define XXH_INLINE_ALL
#include <xxhash.h>

#define private public  // (The readers keep their file lists to themselves.)
#include <xcontent_file_system.h>
#include <iso_file_system.h>
#undef private

template <class Files> static int list(const Files &fs) {
    if (!fs) { std::puts("refused"); return 1; }
    std::vector<uint8_t> data;
    for (const auto &[path, place] : fs->fileMap) {
        data.assign(fs->getSize(path), 0);
        if (!fs->load(path, data.data(), data.size())) { std::printf("cannot read %s\n", path.c_str()); return 1; }
        std::printf("%zu %016llx %s\n", data.size(), (unsigned long long)XXH3_64bits(data.data(), data.size()), path.c_str());
    }
    return 0;
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    return XContentFileSystem::check(argv[1]) ? list(XContentFileSystem::create(argv[1])) : list(ISOFileSystem::create(argv[1]));
}
