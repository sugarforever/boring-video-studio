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

- [ ] Both adapters produce files the existing `record-narration` scripts read
      unchanged (`export_initial`, review helpers).
- [ ] Groq audio over the upload limit fails with a message naming the limit
      rather than a vendor error.
- [ ] `audio` and `output` outside the working folder are refused.
- [ ] `pnpm check` and `pnpm vitest run` pass.
