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

- [x] Each module owns one responsibility; `openProductions` composes them.
- [x] Agent messages are pure functions with snapshot tests.
- [x] Production tests pass without edits.

## Comments

Done. `productions.ts` (now 53 lines) composes the service; routes and tests
use it unchanged:

- `registry.ts`: the index, Productions folders, start, open, list, rediscovery
- `catalog.ts`: Artifacts with their review state, and the Gates
- `thread-service.ts`: Comments sent on their own; listing, replying, resolving
- `review-service.ts`: Draft Comments, submit, Inbox, changes since review
- `messages.ts`: the Briefs and every agent message, pinned by
  `app/tests/production-messages.spec.ts` (13 snapshots; the review helper's
  machine-specific command shows as `<review-helper>`)

All 49 Production tests passed without edits.
