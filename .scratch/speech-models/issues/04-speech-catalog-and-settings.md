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

- [x] With no Provider offering Synthesis, Settings › Speech explains what to
      connect instead of an empty list.
- [x] Local faster-whisper is always offered for Transcription and is the
      default.
- [x] Saved defaults survive a restart and are returned by the API.
- [x] Choosing a Speech Model whose Provider is later removed shows it as
      unavailable rather than silently switching.
- [x] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.

**Done (2026-12-05):** `app/src/lib/server/speech/catalog.ts` is the speech
catalog: MiniMax and MiniMax (China) Synthesis (`speech-2.8-hd`,
`speech-2.8-turbo`, `speech-2.6-hd`, `speech-2.6-turbo`, `speech-02-hd`,
`speech-02-turbo`, from MiniMax's T2A v2 docs; `speech-01-*` left out as no
longer documented), Groq `whisper-large-v3` and `whisper-large-v3-turbo`, and
local faster-whisper `small`, `medium`, `large-v3`. Each entry has
`wordTimings`; Transcription offers only those with it.
`app/src/lib/server/speech/settings.ts` keeps the defaults in the settings
table (`speech` row): Synthesis `{providerId, modelId, voiceId}` or none,
Transcription `{providerId (null for this computer), modelId, language}`,
local `small` and `auto` until changed. `GET`/`POST /api/settings/speech`
returns the defaults, each with `available`, and the choices: every saved
Provider with the Capability whose service has catalog entries (a custom
Provider has none yet), named and marked `connected`. A save that names
something not offered, or a language other than `auto` or two lowercase
letters, is refused (400); a default left out of the body is kept.
Settings › Speech (`SpeechSettings.svelte`, new nav item) autosaves; with no
Synthesis Provider it explains what to connect and links to adding MiniMax; a
default whose Provider is gone is shown as "(unavailable)" with a warning and
is not replaced. The Voice is a plain Voice ID field until ticket 06.
Tests: `tests/speech-settings.spec.ts`; `ui-tests/chat.spec.ts` now expects
the three settings categories.
`pnpm check` 0/0, `pnpm vitest run` 299/299, `pnpm test:ui` 5/5.
