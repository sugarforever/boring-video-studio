# 07: `list_voices` and `synthesize_speech` tools

**What to build:** app tools for the agent, registered through the session
manager's `createTools` (as the knowledge tool is):

- `list_voices({ language?, kind? })`: the Voices of the resolved Synthesis
  Provider, without `extra`.
- `synthesize_speech({ text, output, voice? })`: resolves the Speech Model and
  Voice (the Production's Brief, else Settings › Speech; an explicit `voice`
  must be one the user chose in either place), writes the audio and SRT at
  `output` inside the session's working folder, returns paths and duration.
- In a Production, full synthesis is refused while What to Say has not passed;
  a text of at most one sentence (an audition) is allowed. The refusal says
  what is waiting for the user.

The agent never receives a Credential, a Provider id it could switch, or a
vendor error carrying one.

**Blocked by:** 05

**References:** `spec.md` (Solution 5), ADR-0006, glossary (Review Point),
`app/src/lib/server/startup.ts` (`createTools`),
`app/src/lib/server/productions/review.ts` (`gateStates`).

**Seams (agree before writing tests):** the tools invoked through a session
against the MiniMax fixture.

**Status:** ready-for-agent

- [x] `output` outside the working folder (including through a symlink) is
      refused.
- [x] With no Synthesis default configured, the tool says what the user must
      set in Settings › Speech.
- [x] The Approval rule holds for a Production and does not apply to a plain
      chat conversation.
- [x] `pnpm check` and `pnpm vitest run` pass.

**Done (2026-12-05):** `app/src/lib/server/speech/tools.ts`
(`createSpeechTools({ workspace })`), registered for every session in
`startup.ts`; the session manager now passes each session's working folder to
`createTools` (`sessionWorkspace` in `runtime/session.ts`).

- `list_voices({ language?, kind? })`: the chosen Synthesis Provider's Voices
  without `extra` or Provider, the chosen Voice marked.
- `synthesize_speech({ text, output, voice? })`: the Speech Model and Voice
  from Settings › Speech (the Brief's Voice joins in ticket 09); `voice`, if
  given, must be the chosen one. `output` is a relative `.mp3` path; every
  existing folder on the way is resolved and must stay inside the working
  folder (symlinks included) before anything is created. Returns paths
  relative to the working folder, duration, model and Voice.
- Approval rule: a working folder with `production.json` is a Production;
  until `review/manifest.json` records the `what-to-say` Gate as passed, only
  a one-sentence text (at most 300 characters) is synthesized, and the
  refusal says the user must pass What to Say. Read from the Production's own
  files (ADR-0002), so shared code imports no feature.
- Errors come back as tool errors (`isError`): refusals and speech errors as
  written (already free of Credentials), anything else as a generic message.

Tests: `tests/speech-tools.spec.ts` (a scripted agent in a real session
against the MiniMax fixture).
`pnpm check` 0/0, `pnpm vitest run` 314/314, `pnpm test:ui` 6/6.
