# 06: Voice picker with Audition

**What to build:** the Voice picker in Settings › Speech: the Synthesis
Provider's Voices, filter by language and kind, the account's own (cloned,
generated) first, search by name, refresh. **Audition** synthesizes one sample
sentence only when pressed: the current Production's first Narration sentence
when the picker is opened from a Production (ticket 09), otherwise a default
sentence for the Voice's language; the sentence is editable. Auditions are
cached by Provider, Voice, Speech Model and text, so replaying is free. Vendor
fields in `extra` show read-only under "Advanced".

**Blocked by:** 05

**References:** `spec.md` (Solution 4), glossary (Voice).

**Seams (agree before writing tests):** the speech settings HTTP API's Voice
list and audition endpoints; the UI suite against the MiniMax fixture.

**Status:** ready-for-agent

- [x] Opening the picker never synthesizes anything.
- [x] Pressing Audition twice on the same Voice and text calls the vendor once.
- [x] Choosing a Voice saves it as the default.
- [x] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.

**Done (2026-12-05):** `GET /api/settings/speech/voices?providerId=&refresh=1`
lists a Synthesis Provider's Voices (cached, refresh on demand) and never
synthesizes. `POST /api/settings/speech/auditions` synthesizes one sentence
(at most 300 characters) and keeps it in `<DATA_DIR>/speech/auditions/`, keyed
by Provider, Voice, Speech Model and text, so the same Audition is served from
`GET /api/settings/speech/auditions/<id>` without another vendor call
(`app/src/lib/server/speech/auditions.ts`). `VoicePicker.svelte` replaces the
Voice ID field in Settings › Speech: the account's own Voices first, search by
name, language and kind filters, Refresh, an editable Audition sentence
(default: a sentence in the Voice's language, guessed from its name when the
vendor names none; a `sample` prop for ticket 09), Choose saves the default,
vendor fields read-only under Advanced. The UI suite now gives every test a
MiniMax fixture (`ui-tests/harness.ts`); `ui-tests/speech.spec.ts` covers the
picker end to end.
Tests: `tests/voice-auditions.spec.ts`, `ui-tests/speech.spec.ts`.
`pnpm check` 0/0, `pnpm vitest run` 314/314, `pnpm test:ui` 6/6.
