# 04: Speech catalog and Settings › Speech

**What to build:** the app's speech catalog (spec table: MiniMax Synthesis;
Groq `whisper-large-v3` and `whisper-large-v3-turbo`; local faster-whisper
`small`, `medium`, `large-v3`), and a Settings › Speech page with the
defaults: Synthesis Provider, Speech Model and Voice (the Voice picker itself
is ticket 06; until then a Voice id field), and Transcription Speech Model and
language (`auto` or an ISO-639-1 code). Each entry says whether its Speech
Model returns word timings; only those are offered. A speech settings HTTP
API reads and saves the defaults and lists the choices available with the
Providers the user has.

**Blocked by:** 03

**References:** `spec.md` (Solutions 3–4), glossary (Speech Model,
Preference).

**Seams (agree before writing tests):** the speech settings HTTP API.

**Status:** ready-for-agent

- [ ] With no Provider offering Synthesis, Settings › Speech explains what to
      connect instead of an empty list.
- [ ] Local faster-whisper is always offered for Transcription and is the
      default.
- [ ] Saved defaults survive a restart and are returned by the API.
- [ ] Choosing a Speech Model whose Provider is later removed shows it as
      unavailable rather than silently switching.
- [ ] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.
