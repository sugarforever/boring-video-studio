#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
output="$root/dist"
app="$output/Narration Recorder.app"
swift build -c release
binaries="$(swift build -c release --show-bin-path)"
mkdir -p "$output"
staging="$(mktemp -d "$output/.packaging.XXXXXX")"
trap 'rm -rf "$staging"' EXIT
bundle="$staging/Narration Recorder.app"
mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Resources/Licenses"
install -m 644 "$root/Sources/CRapidFuzz/vendor/LICENSE" "$bundle/Contents/Resources/Licenses/RapidFuzz.txt"
install -m 755 "$binaries/NarrationRecorder" "$bundle/Contents/MacOS/NarrationRecorder"
install -m 755 "$binaries/narration-recorder" "$bundle/Contents/MacOS/narration-recorder"
install -m 644 "$root/Support/Info.plist" "$bundle/Contents/Info.plist"
codesign --force --sign - "$bundle/Contents/MacOS/narration-recorder"
if [[ "$(uname -m)" == arm64 ]]; then bash scripts/rnnoise.sh "$bundle"; fi
codesign --force --sign - "$bundle"
codesign --verify --strict "$bundle"
# Repackage only this script's own product, after its replacement is complete.
if [[ -d "$app" ]]; then mv "$app" "$staging/previous.app"; fi
mv "$bundle" "$app"
printf '%s\n' "$app"
