#!/usr/bin/env bash
# The page's readers of disc images and packages against the port's own ones, on packages made from a folder:
#   PORT=<the port> XENON=<its tools/XenonRecomp> CXX=<clang++> bash test/unleashed/packages.sh <folder with a few hundred files> <work folder>
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
FROM=$1; W=$2; PORT=${PORT:-$HERE/../../../nx}; XENON=${XENON:-$PORT/tools/XenonRecomp}; CXX=${CXX:-clang++}
PATH="$(dirname "$CXX"):$PATH"
mkdir -p "$W"
"$CXX" -std=c++20 -O2 -DNOMINMAX -include cstring -include fstream -include vector -include "$XENON/XenonUtils/xbox.h" -I"$PORT/UnleashedRecomp/install" -I"$PORT/UnleashedRecomp" \
  -I"$XENON/XenonUtils" -I"$XENON/thirdparty/xxHash" -I"$XENON/thirdparty/simde" \
  "$HERE/port_readers.cpp" "$PORT/UnleashedRecomp/install/xcontent_file_system.cpp" "$PORT/UnleashedRecomp/install/iso_file_system.cpp" \
  "$XENON/XenonUtils/memory_mapped_file.cpp" -o "$W/port_readers.exe"
for kind in stfs svod iso; do
  out=$W/test_$kind; [ $kind = iso ] && out=$out.iso
  python "$HERE/make_packages.py" $kind "$FROM" "$out"
  "$W/port_readers.exe" "$out" | tr -d '\r' | LC_ALL=C sort > "$W/$kind.port"
  node "$HERE/packages_node.mjs" "$out" | LC_ALL=C sort > "$W/$kind.page"
  echo "$kind: $(wc -l < "$W/$kind.port") files, $(cmp "$W/$kind.port" "$W/$kind.page" && echo the same)"
done
