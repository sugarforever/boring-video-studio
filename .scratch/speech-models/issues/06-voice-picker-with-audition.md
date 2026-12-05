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

- [ ] Opening the picker never synthesizes anything.
- [ ] Pressing Audition twice on the same Voice and text calls the vendor once.
- [ ] Choosing a Voice saves it as the default.
- [ ] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.
