# 01: Shared server kit

**What to build:** One place for the server bootstrapping every feature
repeats: the data directory and SQLite opening (directory 0700, file 0600, WAL,
synchronous FULL), the process-wide singleton that survives SvelteKit's
separate bundles, atomic file writes, and the default agent runtime that
creates a conversation with the default provider and submits messages.

Atomic writes use a unique temporary name. Today `threads.ts`,
`productions.ts` and `cut/sessions.ts` write `<file>.tmp`, so two concurrent
writes to one file share the temporary file and one can rename the other's
half-written content into place.

**References:** `spec.md`.

**Status:** ready-for-agent

**Verification (runnable):** a test that many concurrent atomic writes to one
file all succeed and leave one complete value; `pnpm vitest run`; `pnpm check`.

- [x] `$lib/server/shared/` holds `sqlite`, `singleton`, `atomic` and `agent-runtime`.
- [x] Productions, 剪辑仔, Narration and Settings open SQLite through it; Knowledge too where it is a one-line change.
- [x] Every process singleton uses the shared helper.
- [x] Production and 剪辑仔 use the shared agent runtime, keeping their own error codes.
- [x] No feature writes a fixed `<file>.tmp`.
- [x] `pnpm vitest run` and `pnpm check` pass.

## Comments

Done. `$lib/server/shared/{sqlite,singleton,atomic,agent-runtime}.ts`, tested
in `app/tests/shared-server.spec.ts` (50 concurrent writes to one file).
Productions, 剪辑仔, Narration, Settings and Knowledge open SQLite through
`openDatabase`; all six process singletons use `processSingleton` with their
existing keys, so tests that seed them are unchanged. The Runtime's own
synchronous endpoint and manifest writes (`runtime/manager.ts`,
`runtime/session.ts`) are single-writer and were left as they are.
