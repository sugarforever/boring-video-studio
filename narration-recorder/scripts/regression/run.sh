#!/bin/zsh
set -euo pipefail
setopt extendedglob
suite=${0:A:h}
cd "$suite/../.."
fixtures=${1:-"$HOME/Movies/Narration Recorder Fixtures"}
results=$(mktemp -d "${TMPDIR:-/tmp}/narration-regression.XXXXXX")
echo "Results: $results"
(cd "$fixtures" && shasum -a 256 -c "$suite/fixtures.sha256")
for sample in Theater Harbor MiniMax; do
    mkdir "$results/$sample"
    cp "$fixtures/$sample/"{original.wav,script.txt} "$results/$sample/"
done
samples=("$results"/{Theater,Harbor,MiniMax})
if [[ -n ${2:-} ]]; then
    (cd "$2" && shasum -a 256 -c "$suite/ferry.sha256")
    mkdir "$results/Ferry"
    cp "$2/"{original.wav,script.txt,transcript.jsonl} "$results/Ferry/"
    samples+=("$results/Ferry")
fi
swift build
bin=$(swift build --show-bin-path)
# Compile the probe in the same file as the private recording pipeline.
# Production targets keep their normal access levels and entry point.
cat Sources/NarrationRecorder/RecorderModel.swift "$suite/Replay.swift" > "$results/ModelReplay.swift"
swiftc -whole-module-optimization -swift-version 6 -I "$bin/Modules" -I "$bin/CRapidFuzz.build" \
    Sources/NarrationRecorder/*.swift~*/RecorderModel.swift~*/NarrationApp.swift \
    "$results/ModelReplay.swift" "$bin"/RecorderCore.build/*.swift.o \
    "$bin"/CRapidFuzz.build/*.o -lc++ -o "$results/replay"
"$results/replay" "${samples[@]}" | tee "$results/replay.log"
python3 "$suite/verify.py" "$results"
