#!/usr/bin/env bash
# Builds FFmpeg from this package as a Linux library (libffmpeg.so). It shows that the source here is complete, and is a
# place to start for your own version. Electron builds the Windows DLL inside its full tree: see README.md.
#
#   GN=<gn> CLANG=/usr/lib/llvm-18 ./build-linux.sh [Chromium|Chrome] [folder]
#
# "Chromium" leaves out H.264 and AAC, "Chrome" has them. Needs Python 3, ninja, patch, a gn from 2026 or later
# (conda-forge has one), and Clang with its runtime library (libclang-rt-18-dev on Ubuntu).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
branding=${1:-Chromium}
work=$(mkdir -p "${2:-ffmpeg-work}" && cd "${2:-ffmpeg-work}" && pwd)
gn=${GN:-gn} clang=${CLANG:-/usr/lib/llvm-18}
src=$work/src
[ -e "$src" ] && { echo "$src is already there. Choose another folder."; exit 1; }
proprietary=false; [ "$branding" = Chrome ] && proprietary=true

mkdir -p "$src/third_party/ffmpeg" "$src/out"
tar xzf "$here"/chromium-build-*.tar.gz -C "$src" --strip-components=1
tar xzf "$here"/ffmpeg-*.tar.gz -C "$src/third_party/ffmpeg" --strip-components=1
while read -r p; do patch -s -p1 -d "$src/third_party/ffmpeg" < "$here/patches/$p"; done < <(grep . "$here/patches/.patches")

# What gclient would write, and stand-ins for Chromium's test code, which Opus's own tests name.
echo 'LASTCHANGE=0' > "$src/build/util/LASTCHANGE"; echo 0 > "$src/build/util/LASTCHANGE.committime"
cat > "$src/build/config/gclient_args.gni" <<'GN'
build_with_chromium = true
checkout_android = false
checkout_clang_coverage_tools = false
checkout_glic_e2e_tests = false
checkout_ios_webkit = false
checkout_mutter = false
checkout_openxr = false
checkout_src_internal = false
cros_boards = ""
cros_boards_with_qemu_images = ""
generate_location_tags = true
GN
mkdir -p "$src/base/test" "$src/testing/gtest" "$src/third_party/rust-toolchain"
echo 'group("base") {}' > "$src/base/BUILD.gn"
echo 'group("test_support") { testonly = true }' > "$src/base/test/BUILD.gn"
printf 'group("%s") { testonly = true }\n' gtest gtest_main > "$src/testing/gtest/BUILD.gn"
printf 'group("%s") {}\n' pytype_dependencies test_scripts_shared > "$src/testing/BUILD.gn"
echo 'rustc 0.0.0' > "$src/third_party/rust-toolchain/VERSION"
cat > "$work/dot.gn" <<'GN'
buildconfig = "//build/config/BUILDCONFIG.gn"
script_executable = "python3"
root = "//third_party/ffmpeg"
GN

# Chromium pins its own Clang (tools/clang/scripts/update.py). An older one doesn't know every option, so drop those.
version=$("$clang/bin/clang" -dumpversion | cut -d. -f1)
mkdir -p "$work/clang/bin"
ln -s "$clang"/bin/* "$work/clang/bin/"
for c in clang clang++; do
  rm "$work/clang/bin/$c"
  cat > "$work/clang/bin/$c" <<PY
#!/usr/bin/env python3
import os, sys
unknown = ('-fdiagnostics-show-inlining-chain', '-fno-lifetime-dse', '-fsanitize-ignore-for-ubsan-feature', '-Wa,--crel')
os.execv('$clang/bin/$c', ['$c'] + [a for a in sys.argv[1:] if not a.startswith(unknown)])
PY
  chmod +x "$work/clang/bin/$c"
done
runtime=lib/clang/$version/lib
mkdir -p "$work/clang/$runtime/x86_64-unknown-linux-gnu"
ln -s "$clang/$runtime/linux/libclang_rt.builtins-x86_64.a" "$work/clang/$runtime/x86_64-unknown-linux-gnu/libclang_rt.builtins.a"
ln -s "$clang/lib/clang/$version/include" "$work/clang/lib/clang/$version/include"

"$gn" gen "$src/out/ffmpeg" --root="$src" --dotfile="$work/dot.gn" --args="
  is_debug=false is_component_build=false is_component_ffmpeg=true symbol_level=0
  ffmpeg_branding=\"$branding\" proprietary_codecs=$proprietary
  clang_base_path=\"$work/clang\" clang_version=\"$version\" clang_use_chrome_plugins=false
  enable_rust=false use_custom_libcxx=false use_mold=false use_sysroot=false use_thin_lto=false
  chrome_pgo_phase=0 treat_warnings_as_errors=false"
ninja -C "$src/out/ffmpeg" third_party/ffmpeg
echo "$src/out/ffmpeg/libffmpeg.so"
