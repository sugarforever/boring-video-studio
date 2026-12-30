"""Check the real export against independent source landmarks and caption expectations."""

import json
import re
import subprocess
import sys
from pathlib import Path


# Times are milliseconds inside the original utterances, away from splice edges.
# Keep the expected order explicit because the MiniMax opening moves backwards.
CASES = {
    "Theater": (
        [4000, 20400, 26000, 33100, 42300, 48100, 51000],
        [8800, 14400, 45000],
        ["出门前", "我沿着路灯", "小剧场", "最后一幕", "台下安静", "门口等朋友", "我们打算拍三张照片", "慢慢走回家"],
    ),
    "Harbor": (
        [13400, 16700, 26100, 34200, 48700, 54200, 59100, 63000],
        [5300, 20800, 39300],
        ["清晨的", "刚靠岸", "我们沿着岸边", "镇上的面包店", "店员把刚出炉", "整条街", "傍晚的灯塔", "三张照片", "小路回家"],
    ),
    "MiniMax": (
        [20200, 21600, 23300, 7000, 12900, 14000, 17500, 26800, 29500, 30000, 33400],
        [1300, 9400, 27500, 29200],
        ["we will cover three simple steps", "check the recording", "heavy clouds", "bright lights",
         "boats", "finally", "the finished recording", "original file"],
    ),
}


def pcm(path):
    return subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", "48000", "-f", "s16le", "-"
    ])


def check(condition, message):
    if not condition:
        raise ValueError(message)


def normalize(text):
    return re.sub(r"[^a-z0-9一-鿿]", "", text.lower())


def verify(folder, kept, removed, anchors):
    original = pcm(folder / "original.wav")
    edited = pcm(folder / "Edited.wav")
    timeline = json.loads((folder / "timeline.json").read_text())
    ranges = [(part["startMs"], part["endMs"]) for part in timeline["retained"]]
    # The last audio sample can extend past the integer-millisecond timeline.
    expected = b"".join(original[start * 96:end * 96] for start, end in ranges)
    check(edited.startswith(expected) and len(edited) - len(expected) < 96, "PCM differs from plan")
    observed = [point for start, end in ranges for point in sorted(kept + removed) if start <= point < end]
    check(observed == kept, f"wrong source selection or order: {observed}")

    packets = [json.loads(line) for line in (folder / "captions.jsonl").read_text().splitlines()]
    cursor = 0
    for packet in packets:
        for word in packet["timing"]:
            if span := word.get("span"):
                check(cursor <= span["startMs"] < span["endMs"] <= len(edited) / 96, f"bad timestamp: {word}")
                cursor = span["endMs"]
    check(cursor > 0, "missing timestamps")
    text = normalize("".join(packet["text"] for packet in packets))
    position = 0
    for anchor in map(normalize, anchors):
        check(text.count(anchor) == 1 and text.find(anchor) >= position, f"missing or repeated: {anchor}")
        position = text.index(anchor) + len(anchor)
    check("店店员" not in text, "discarded word leaked into captions")
    recheck = normalize((folder / "recheck.txt").read_text())
    if folder.name == "MiniMax":
        for transcript in (text, recheck):
            # The next sentence starts "Before we finish, check ...". Apple
            # sometimes inflects its verb. Count retries inside the target sentence.
            passage = transcript.split("beforewefinish", 1)[0]
            check(passage.count("finished") == 1 and "thefinishedrecording" in passage,
                  "missing or repeated English phrase")
    print(f"PASS {folder.name}: {len(edited)/96000:.3f}s, {len(anchors)} caption anchors, PCM and timing")


if __name__ == "__main__":
    for name, case in CASES.items():
        verify(Path(sys.argv[1]) / name, *case)
