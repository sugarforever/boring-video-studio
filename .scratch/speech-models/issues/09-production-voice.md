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

- [ ] Changing the default Voice later does not change an existing Production's
      Voice.
- [ ] `synthesize_speech` in a Production uses the Brief's Voice.
- [ ] `pnpm check`, `pnpm vitest run` and `pnpm test:ui` pass.
