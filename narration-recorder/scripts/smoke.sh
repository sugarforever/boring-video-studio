#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
app="$root/dist/Narration Recorder.app"
cli="$app/Contents/MacOS/narration-recorder"
test -x "$cli"
test -s "$app/Contents/Resources/Licenses/RapidFuzz.txt"
test "$(plutil -extract LSMinimumSystemVersion raw "$app/Contents/Info.plist")" = 26.0
codesign --verify --strict "$app"
if [[ "$(uname -m)" == arm64 ]]; then
    codesign --verify --strict "$app/Contents/Frameworks/librnnoise.dylib"
    test -s "$app/Contents/Resources/Licenses/RNNoise.txt"
fi
otool -L "$app/Contents/MacOS/NarrationRecorder" | grep -q "/AVKit.framework/"

workspace="$(mktemp -d "${TMPDIR:-/tmp}/narration-smoke.XXXXXX")"
trap 'rm -rf "$workspace"' EXIT
cat > "$workspace/request.json" <<'JSON'
{"schemaVersion":1,"requestId":"packaged-smoke","title":"口播试录","mode":"video","layout":"whole","input":{"format":"plainText","text":"这是一段本机口播试录。","locale":"zh-CN"}}
JSON
response="$("$cli" open --request "$workspace/request.json" --workspace "$workspace" --prepare-only --json)"
recording_id="$(printf '%s' "$response" | /usr/bin/plutil -extract recordingId raw -)"
"$cli" status --workspace "$workspace" --id "$recording_id" --json |   /usr/bin/plutil -extract recordingId raw - | /usr/bin/grep -Fx "$recording_id"

printf '%s\n' '# 口播试录' '' '这是一段 **Markdown** 测试稿。' > "$workspace/测试 口播.md"
response="$(cd "$workspace" && "$cli" record --script '测试 口播.md' --locale zh-CN --prepare-only)"
request_path="$(printf '%s' "$response" | plutil -extract requestPath raw -)"
test "$(plutil -extract title raw "$request_path")" = '测试 口播'
test "$(plutil -extract input.locale raw "$request_path")" = zh-CN
test "$(plutil -extract input.text raw "$request_path")" = "$(printf '%s\n\n%s' '口播试录' '这是一段 Markdown 测试稿。')"
test "$(printf '%s' "$response" | plutil -extract status raw -)" = opening
printf '%s\n' 'PASS: signed application bundle and packaged CLI handoff'
