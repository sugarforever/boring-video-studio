---
name: record-narration
description: Use for webcam framing, script-based narration recording with optional video, or reviewing takes into narration audio, subtitles and synchronized camera exports.
---

# Record Narration

Produce human-recorded narration and reviewed, timed subtitles from an existing UTF-8 script. Resolve bundled paths relative to this skill's directory; run the commands below there with absolute project paths. Treat recorded speech as the content authority and the script as context for recognition and progression. Preserve original takes, coherent improvisation and speaking speed. Remove abandoned retries when a complete replacement is identifiable. General pause compression and TTS are outside this workflow; recording-handoff processing and acceptance are defined in [processing.md](references/processing.md).

For webcam preview or capture, a handoff containing `video`, or camera export, read [camera.md](references/camera.md) before session setup or processing.

## 1. Establish the session

Resolve the script and project directory from the request. For a new recording, choose `<project>/narration/recording-YYYYMMDD-HHMMSS`. For a continuation, including draft revisions and repeated recording, reuse the existing session path. The session's `script.txt` is the current draft; each take retains its own script snapshot. For segmented submissions, use the assembled reference defined in [segments.md](references/segments.md). For continuous recordings, set the recording’s reference script once: for a submitted session take, use its script path in `handoff.json`; for directly imported audio, use the supplied matching script, or the backup take’s snapshot as defined in [recovery.md](references/recovery.md). Use that reference for retake review, correction and delivery.

**Ready to proceed:** the script and session path are known.

## 2. Open the recorder and let the user record

For individual segments, draft editing, version management or segmented handoff, read [segments.md](references/segments.md). It defines the segmented branch and its submission/processing criteria; the whole-take criteria below apply to continuous recordings.

Start a long-running process and retain its process handle:

```bash
python3 scripts/recorder.py --script /absolute/path/NARRATION.md \
  --session /absolute/path/project/narration/recording-YYYYMMDD-HHMMSS
```

Rerunning this command for the same session reuses its running service and URL without opening another tab. When the user revises the draft, run the same command with `--update-script`; the existing page picks up the new text while idle. Finish or recover incomplete takes before updating; for unrecoverable takes, follow [recovery.md](references/recovery.md). Keep the session directory and `recorder-server.json` private; the latter contains the local access token. If the service has stopped, restart it on the same port. Resolve an occupied port rather than selecting a new one.

**Recorder ready:** the service is reachable for the intended session. After a draft update, verify that the existing page displays the requested text and previous takes retain their script snapshots. If the page cannot be inspected, report the display check as pending.

Give the user the printed browser URL, including its token fragment, and the session path. For preview-only requests, finish at the camera reference’s **Preview ready** gate; the recording and submission steps below apply when recording is requested.

Ask them to choose a microphone, then record each segment: start, stop and listen, keep a version, and click “按段落顺序交接所选录音” once every segment has one. For a continuous take, they switch the menu to whole-script recording, select a take and click “使用选中版本，交给 Codex”. They can pause/resume or record another version. After saving, they can drag across the waveform and play that selection to inspect short retries. Microphone permission and recording controls belong to the user.

Leave the service running and yield the chat while they record. Explain that they must return and say “录好了，继续处理”; the page saves a handoff file but does not send a chat message. If opening, saving or recording fails, read [recovery.md](references/recovery.md).

**Recording submitted:** after the user resumes, `session.json` has status `ready`, its selected take is complete, and `handoff.json` names that same take and an existing audio file. Otherwise report the current state and help them finish selecting/submitting. Once submitted, processing can continue without the recorder service.

## 3. Prepare audio and transcribe

Use an existing compatible environment when available. Recording needs Python 3.10+; processing needs `ffmpeg` and `ffprobe`, plus this skill’s `requirements.txt` installed in a Python 3.11/3.12 virtual environment outside the skill directory. If dependencies are missing, or only part of processing succeeded, read [recovery.md](references/recovery.md).

On recording handoff, read [processing.md](references/processing.md) and complete its noise-reduction stage before normalization, transcription and retake editing. Use the treated candidate with `--audio` in the command below, retaining its session and script association. For quieter pauses or distant background voices, [background.md](references/background.md) defines an optional suppression helper.

Tell the user that first use may download model weights; audio processing runs locally, and so does transcription unless the user chose a Provider for it in the app. Choose the spoken language (`zh` for Chinese, `auto` when uncertain) and a new output directory:

```bash
/path/to/venv/bin/python scripts/process_audio.py prepare \
  --audio /absolute/path/new-version/denoised.wav --output /absolute/path/processed-v1 \
  --transcribe --language zh
```

This uses ffmpeg-normalize to measure and apply a uniform gain, then transcribes `narration.wav`. Preserve the loudness report: peak headroom can require a quieter target. A dynamic fallback stops export rather than amplifying quiet passages separately. Use `--help` on the subcommand for alternate inputs or model settings.

**In Boring Video Studio** (the `transcribe_audio` tool exists), the app transcribes with the Transcription Speech Model and language the user chose, on this computer or at a Provider. Wherever this skill runs `process_audio.py transcribe`, call `transcribe_audio` with the audio and an output folder that holds no transcript yet, both relative to the working folder; leave `language` out unless the user named one for this recording. Here, run `prepare` without `--transcribe`, then transcribe its `narration.wav` into the same output directory. When that directory then lacks `initial-layout-status.json`, lay out the initial subtitles:

```bash
/path/to/venv/bin/python scripts/process_audio.py initial \
  --transcript /absolute/path/processed-v1/transcript.raw.json
```

For audio outside the working folder, use the script as above.

**Ready for editing:** the WAV is decodable, raw cues locate speech, and `transcript.raw.json` plus the raw SRT are saved. Initial subtitles, a proofreading draft, either export or `initial-layout-status.json` records why not. Retain raw zero-duration tokens and their shared-timing notes. For other export failures, read [recovery.md](references/recovery.md).

## 4. Resolve retakes before correcting subtitles

Follow [retakes.md](references/retakes.md) even when transcription is fluent; for segmented submissions, review the assembled audio. For transcript-based decisions, acoustic cuts and local review previews, use [agent-edit.md](references/agent-edit.md).

**Supported edits exported:** cuts have an edit report and a fresh transcript; without cuts, reuse step 3's artifacts. The audio-review ledger accounts for candidates, user reports and remaining gaps; `REVIEW.md` summarizes its status. Correct only the final audio's transcript.

## 5. Correct recognition against the script

Read the reference script established in step 1 and the complete final transcript. Correct recognition errors and punctuation using audio evidence and context; preserve intelligible spoken wording, including off-script additions, omissions and changed examples. A difference from the script alone is not a recognition error. Apply the author-intent and capability rules in the retake reference to unresolved passages, and record their IDs, times and disposition in `REVIEW.md`.

Write `corrections.json` as an array of changed cue IDs and replacement text; use `[]` if no changes are needed. For example, when cue 3 clearly misrecognized the spoken product name:

```json
[{"id": 3, "text": "然后交给 Codex 处理。"}]
```

Apply the reviewed changes:

```bash
python3 scripts/process_audio.py correct \
  --transcript /absolute/path/processed-v1/transcript.raw.json \
  --corrections /absolute/path/processed-v1/corrections.json \
  --output /absolute/path/processed-v1/reviewed
```

**Correction complete:** every cue has been considered; reviewed cue IDs and times match the raw cues, all text changes have evidence, and unresolved differences are documented. The corrected JSON's `segments` hold the reviewed text; its `words` keep the raw recognition and its timing.

## 6. Phrase subtitles and hand off

Read [subtitles.md](references/subtitles.md), write the subtitle lines yourself by meaning, and export the delivery subtitles to its completion criterion. Record the results in `REVIEW.md` alongside the audio review.

Deliver clickable absolute paths to the final WAV, final subtitle SRT and corresponding transcript JSON, script snapshot and review notes; include the edit report when cuts were made. Keep original takes and chunks available. Follow [processing.md](references/processing.md) to deliver the processing report and obtain explicit acceptance of this audio version before downstream production. Replacing an existing project's audio requires the user's requested scope to cover that change.

**Delivery status:** report the audio review, under the retake reference's completion criteria, and the subtitle review separately. Unfinished review is named as incomplete in both `REVIEW.md` and the final response.
