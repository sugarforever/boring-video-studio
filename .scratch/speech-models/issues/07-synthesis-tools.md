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

- [ ] `output` outside the working folder (including through a symlink) is
      refused.
- [ ] With no Synthesis default configured, the tool says what the user must
      set in Settings › Speech.
- [ ] The Approval rule holds for a Production and does not apply to a plain
      chat conversation.
- [ ] `pnpm check` and `pnpm vitest run` pass.
