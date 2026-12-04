# 05: Split the Productions service

**What to build:** `lib/server/productions/productions.ts` (830 lines, one
closure) splits into modules by responsibility behind the unchanged
`openProductions` facade: the index (registration, folders, rediscovery),
Threads, Reviews (Draft Comments, submit, Approvals, Gates, Review Requests,
Changes since review), and the agent messages as pure functions with
snapshot tests that pin their wording.

**References:** `spec.md`.

**Blocked by:** 01, 02.

**Status:** ready-for-agent

**Verification (runnable):** the existing Production HTTP-seam tests pass
unchanged; message snapshot tests; `pnpm check`.

- [ ] Each module owns one responsibility; `openProductions` composes them.
- [ ] Agent messages are pure functions with snapshot tests.
- [ ] Production tests pass without edits.
