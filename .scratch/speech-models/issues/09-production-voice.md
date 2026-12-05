# 09: A Production's Voice

**What to build:** a Production may use a Voice other than the default. The
Production page shows the Voice in use with the Voice picker (ticket 06),
opened with the Production's first Narration sentence as the audition text.
The Production's Brief records the Voice, its Provider and Speech Model, and
where the choice came from (Preference or this Production); the tools
(tickets 07, 08) read it before Settings. A new Production starts from the
Preference and records it in the Brief at creation.

**Blocked by:** 06, 07

**References:** `spec.md` (Solution 6), glossary (Brief, Preference),
`app/src/lib/server/productions/messages.ts`.

**Seams (agree before writing tests):** the productions HTTP API; the Brief
file as written.

**Status:** ready-for-agent

- [x] Changing the default Voice later does not change an existing Production's
      Voice.
- [x] `synthesize_speech` in a Production uses the Brief's Voice.
- [x] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.

**Done (2026-12-05):** the Brief's `## Speech` section
(`app/src/lib/server/speech/brief.ts`): Voice, Synthesis Speech Model and
Provider, where the Voice was chosen, Transcription Speech Model and language,
written in a fixed form the app reads back.

- A new Production writes the Preference into its Brief at creation
  (`registry.ts`), or says none is chosen yet. Changing the Preference later
  leaves the Brief alone.
- `GET/POST /api/productions/[id]/voice` (`productions/voice.ts`): the Voice in
  use and whether its Provider still offers it, the Preference, the Synthesis
  choices and the first Narration sentence (front matter, headings and comments
  skipped, Markdown stripped, at most 300 characters). POST takes
  `{ providerId, modelId, voiceId }` (checked against what Providers offer) or
  `{ usePreference: true }`, and keeps the Transcription choice.
- Production page: a Voice button in the header opens the Voice picker with
  that sentence as the audition text, the source of the Voice, the Speech
  Model, and "Use the default Voice" once the Production has its own.
- The tools read the Brief first: `synthesize_speech` and `list_voices` use the
  Brief's Voice (the Preference's Voice may still be named), and
  `transcribe_audio` the Brief's Transcription choice. A Brief Voice whose
  Provider is gone is refused, telling the agent to ask the user.

Tests: `tests/production-voice.spec.ts` (productions HTTP API and the Brief as
written), `tests/speech-tools.spec.ts`, `ui-tests/speech.spec.ts`.
`pnpm check` 0/0, `pnpm vitest run` 325 (324 in the full run, plus a flaky `secrets.spec` tamper test fixed and rerun), `pnpm test:ui` 7/7.
