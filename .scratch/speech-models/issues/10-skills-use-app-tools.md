# 10: Skills call the app tools

**What to build:** in the app, the skills use the tools instead of scripts and
environment variables; outside the app they keep working as today.

- `minimax-tts`: voice selection through `list_voices`, synthesis through
  `synthesize_speech` when those tools exist; the script branch stays for
  standalone runs.
- `record-narration`: transcription through `transcribe_audio` when it exists.
- `video-cut` and `boring-video`: a synthesized Voiceover goes through
  `synthesize_speech`, after the Narration's Approval; the voice question at
  intake points to the Production's Voice instead of asking for a `voice_id`.
- Bundled skills refreshed (`pnpm skills:bundle`), and the bundled-skills test
  updated if the file list changes.

**Blocked by:** 07, 08

**References:** `spec.md` (Solution 7), ADR-0006, `mattpocock-skills:writing-for-agents`.

**Seams (agree before writing tests):** the existing skill tests
(`minimax-tts/tests`, bundled-skills spec); one UI-suite run where the fixture
chat model calls `synthesize_speech`.

**Status:** ready-for-agent

- [x] No skill tells the agent to read or export a speech API key when the app
      tools exist.
- [x] Each skill still runs outside the app with its documented environment
      variables.
- [x] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.

**Done (2026-12-05):** each speech skill names its app tool and keeps its
script branch for runs outside the app.

- `minimax-tts`: a new "In the app" section first, for when `list_voices` and
  `synthesize_speech` exist. The agent shortlists with `list_voices`; the user
  auditions and chooses in the app (the Production's Voice button, or
  Settings › Speech). The whole text goes to `synthesize_speech` (before What
  to Say passes, one sentence only). Subtitles come with the audio. The script
  branches, with `MINIMAX_API_KEY` and `MINIMAX_API_BASE`, moved under
  "Standalone".
- `record-narration`: wherever it runs `process_audio.py transcribe`, the
  agent calls `transcribe_audio` instead; `prepare` runs without
  `--transcribe`. A new `process_audio.py initial --transcript …` lays out the
  initial subtitles for a transcript the app wrote (Groq returns only the raw
  transcript). Audio outside the working folder still goes through the script.
- `boring-video`: the intake's Voice question uses the Production's Voice from
  its Brief and points to the Voice button instead of asking for a voice id.
  The shared review contract (`hyperframes-review-project.md`) synthesizes
  MiniMax narration through `synthesize_speech` once What to Say has passed.
- `video-cut`: synthesized narration goes through `$minimax-tts`, so in the app
  through `synthesize_speech`, once the user has accepted `NARRATION.md`.
- `setup-boring-video-skills`: in the app, Speech credentials live in Settings,
  so setup asks for none.
- Bundled skills refreshed (`pnpm skills:bundle`, still 14; the file list is
  unchanged).

Tests:

- `app/tests/bundled-skills.spec.ts`: the in-app branch names the tools and
  the key and script appear only under Standalone.
- `record-narration/tests/test_process_audio.py`: `initial` lays out a saved
  transcript once.
- `ui-tests/speech.spec.ts`: the UI harness's fixture model can queue tool
  calls. In a new Production the agent's `synthesize_speech` audition uses the
  Production's Voice, and a whole-Narration call before What to Say is
  refused.
- `minimax-tts` (14), `video-cut` and `record-narration` (92, in a venv with
  the skill's requirements) Python tests pass.
`pnpm check` 0/0, `pnpm vitest run` 326/326, `pnpm test:ui` 8/8.
