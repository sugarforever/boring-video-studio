# 02: Feature boundaries

**What to build:** Production stops importing from 剪辑仔. Safe file serving
(path containment, content types, byte ranges) moves to
`$lib/server/shared/files.ts` with a feature-neutral `FILE_NOT_FOUND` error.
The agent conversation panel moves to `$lib/components/agent/`. A test scans
`app/src` and fails when a file of one feature imports a file of another
(features and paths are listed in `spec.md`).

**References:** `spec.md`.

**Blocked by:** 01.

**Status:** ready-for-agent

**Verification (runnable):** the boundary test, which fails before the move;
`pnpm vitest run`; `pnpm check`; `pnpm test:ui`.

- [x] File serving lives in shared code and both features use it.
- [x] The agent panel lives in `components/agent/` and both pages use it.
- [x] A test fails on any cross-feature import, and passes now.
- [x] `pnpm vitest run`, `pnpm check` and `pnpm test:ui` pass.

## Comments

Done. `server/cut/files.ts` → `server/shared/files.ts` (error code
`FILE_NOT_FOUND`; `CUT_NOT_FOUND` now means a missing cut project or source).
`components/cut/AgentPanel.svelte` → `components/agent/`. `TextAnchor` moved
to `$lib/anchors` (re-exported from `$lib/productions`) so shared code no
longer imports Production. `app/tests/module-boundaries.spec.ts` checks both
directions: no feature imports another, and shared code imports no feature.
`routes/cut-runtime/` belongs to 剪辑仔.
