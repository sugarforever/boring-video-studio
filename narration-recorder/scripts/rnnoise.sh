#!/bin/bash
# Called at packaging time only. The wheel contains the standalone C library.
set -euo pipefail
bundle="$1"
cache="$PWD/.build/rnnoise-0.4.6.whl"
hash=6110acdbb1aa992fc4122cc5a23d8efa07553abca9cd867c11cb2a64c94f73e8
url=https://files.pythonhosted.org/packages/b4/e5/6c85b7d8aaee8e04f730fdbd8295f1d3e5d6dcfb5c1cf8f8b7b22a1fccc7/pyrnnoise-0.4.6-py3-none-macosx_26_0_universal2.whl
verify() { echo "$hash  $1" | shasum -a 256 -c -; }
if [[ ! -f "$cache" ]] || ! verify "$cache"; then
    tmp=$(mktemp "$cache.XXXXXX")
    trap 'rm -f "$tmp"' EXIT
    curl -fsSL --retry 2 "$url" -o "$tmp"
    verify "$tmp"
    mv "$tmp" "$cache"
fi
mkdir -p "$bundle/Contents/Frameworks"
lib="$bundle/Contents/Frameworks/librnnoise.dylib"
unzip -p "$cache" '*/librnnoise.dylib' > "$lib"
lipo "$lib" -verify_arch arm64
install -m 644 Support/RNNoise-LICENSE.txt "$bundle/Contents/Resources/Licenses/RNNoise.txt"
unzip -p "$cache" '*/licenses/LICENSE' > "$bundle/Contents/Resources/Licenses/PyRNNoise.txt"
codesign --force --sign - "$lib"
