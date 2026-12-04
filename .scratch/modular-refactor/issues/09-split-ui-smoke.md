# 09: Split the UI smoke into independent specs

**What to build:** `scripts/smoke-ui.mjs` is one 530-line chain; an early
failure hides every later check. Split it into Playwright specs per mode, each
with its own data directory, using the installed `@playwright/test`.

Also: `conversation-api.spec.ts` and `desktop-lifecycle.spec.ts` run
`pnpm build` in `beforeAll`, so `pnpm vitest run` and `pnpm test:ui` cannot run
at the same time (both write `.svelte-kit/output`). Build once, or build into
separate output directories.

**References:** `spec.md`.

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test:ui` runs the specs; one failing spec
does not stop the others.

- [ ] One spec per mode, isolated data.
- [ ] Every check in the current smoke is kept.
- [ ] The unit suite and the UI suite can run at the same time.
