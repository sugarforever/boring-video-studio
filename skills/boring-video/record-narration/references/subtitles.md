# Subtitle phrasing

You decide where each cue breaks, by meaning. The script times your breaks against the recognized words and reports cues worth a second look. Run this on the final audio's corrected transcript.

## Write one cue per line

Read the whole corrected transcript, then write `subtitle-lines.txt`: the same wording, one cue per line. The initial subtitles are a proofreading draft with automatic breaks; phrase afresh from the text.

- **One complete thought per cue.** Break where a speaker would: between clauses, or after a topic the next cue comments on.
- **Keep names whole:** products, buttons, commands, file names, and numbers with their units.
- **Keep modifiers with what they modify:** a phrase ending in “的” stays with its noun; a preposition or conjunction starts the next cue.
- **Keep short parallel items together** in one cue.
- **Aim for a display width of 18 or less; 20 is the limit for an ordinary cue.** A CJK character or full-width mark counts 1; a Latin letter, digit or space counts 0.5. An unbreakable thought may run over.
- **Punctuate inside a cue only.** The break replaces a comma or full stop at its end; keep ？ and ！.

```text
右边的 Agent
选这个 Bot 用哪个 Agent 和模型
我选择 Codex 下面的 GPT-6.1
```

Filling each cue to the limit instead gives “右边的 Agent，选这个 / Bot 用哪个 Agent / 和模型，我选择 Codex”, which splits every thought.

Put wording fixes found here into `corrections.json` and rerun `correct`; the command rejects lines whose wording differs from the transcript, ignoring punctuation.

## Time the cues

```bash
/path/to/venv/bin/python scripts/process_audio.py delivery \
  --transcript /absolute/path/final/reviewed/transcript.corrected.json \
  --lines /absolute/path/final/subtitle-lines.txt \
  --output /absolute/path/final/delivery
```

A cue starts at its first recognized word and stays up until the next cue, clearing during pauses over 1 second and after 6 seconds at most.

## Review the report

The command prints each issue and saves it under `subtitle_review` in `transcript.delivery.json`. Breaks stay as you wrote them:

- `width`: break at another natural point, or keep an unbreakable thought.
- `reading-speed`: over 9 width units per second. Merge or rebreak if that reads better; fast speech may stay fast.
- `short`: under 0.5 seconds. Merge with a neighbor unless it is a deliberate beat.
- `estimated-timing`: corrected wording left no measured word at the cue's edge. Check the edge against the audio. If it is off, correct that cue's times in both delivery files.

After changing lines, export to a new directory.

**Subtitles complete:** every cue has been read beside its neighbors against the phrasing rules, and every issue has a fix or a reason in `REVIEW.md`. Timing that could not be checked against the audio is listed there and in the delivery status as pending. Hand off `subtitles.srt` and `transcript.delivery.json` from the same export.
