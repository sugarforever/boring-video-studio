# 08: Transcription adapters and `transcribe_audio`

**What to build:** the backend's Transcription interface, two adapters and the
tool:

- **Groq** (OpenAI-compatible `/openai/v1/audio/transcriptions`,
  `response_format=verbose_json`, `timestamp_granularities[]=word` and
  `segment`), for `whisper-large-v3` and `whisper-large-v3-turbo`.
- **Local faster-whisper**: runs the bundled `record-narration`
  `process_audio.py transcribe` with the chosen model and language, as the
  agent's shell does today, and reports its missing-dependency message as is.
- `transcribe_audio({ audio, output, language? })`: resolves the Transcription
  Speech Model (Production's Brief, else Settings), writes
  `transcript.raw.json` in `record-narration`'s shape (`audio`, `language`,
  `model`, `words[{start,end,word,probability?}]`,
  `segments[{id,start,end,text}]`, `segmentation`) and `subtitles.raw.srt` into
  `output` inside the working folder.

**Blocked by:** 04

**References:** `spec.md` (Solutions 3, 5), ADR-0006,
`skills/boring-video/record-narration/scripts/process_audio.py`
(`transcribe`), <https://console.groq.com/docs/speech-to-text>.

**Seams (agree before writing tests):** the Transcription interface against a
Groq fixture server and a fake local runner; the tool through a session.

**Status:** ready-for-agent

- [x] Both adapters produce files the existing `record-narration` scripts read
      unchanged (`export_initial`, review helpers).
- [x] Groq audio over the upload limit fails with a message naming the limit
      rather than a vendor error.
- [x] `audio` and `output` outside the working folder are refused.
- [x] `pnpm check` and `pnpm vitest run` pass.

**Done (2026-12-05):** `app/src/lib/server/speech/transcription.ts` (the
`Transcription` interface, `groqTranscription`, `localTranscription`,
`transcriptionFor`) and `transcribe_audio` in `app/src/lib/server/speech/tools.ts`.

- Groq: multipart upload with `verbose_json`, word and segment timings and the
  language unless `auto`. Groq's words carry no leading space, so non-CJK words
  get one, as faster-whisper writes them and `record-narration` joins them.
  Segments are numbered from 1. Audio over 25 MB, or of a type Groq does not
  take, is refused before any request, naming the limit. Errors keep Groq's
  status and message with the Credential redacted.
- Local: runs the bundled `record-narration/scripts/process_audio.py
  transcribe --audio --output --model --language` (`BORING_VIDEO_PYTHON`,
  default `python3`); its `Error:` message comes back as is.
- An existing `transcript.raw.json` or `subtitles.raw.srt` is never replaced.
- `transcribe_audio({ audio, output, language? })`: the Transcription choice
  from the Production's Brief, else Settings › Speech; `audio` must be a file
  inside the working folder and `output` a folder inside it (symlinks
  resolved). Returns relative paths, language, counts and model.

Tests: `tests/transcription.spec.ts` (Groq fixture `tests/fixtures/groq-server.ts`,
a fake local runner, and `record-narration`'s own `srt()` and `export_initial`
run on the Groq output), `tests/speech-tools.spec.ts`.
`pnpm check` 0/0, `pnpm vitest run` 325 (324 in the full run, plus a flaky `secrets.spec` tamper test fixed and rerun), `pnpm test:ui` 7/7.
