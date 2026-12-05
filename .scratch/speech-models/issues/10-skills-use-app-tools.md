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

- [ ] No skill tells the agent to read or export a speech API key when the app
      tools exist.
- [ ] Each skill still runs outside the app with its documented environment
      variables.
- [ ] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.
