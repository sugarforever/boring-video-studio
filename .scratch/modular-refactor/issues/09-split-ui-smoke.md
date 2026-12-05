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

- [x] One spec per mode, isolated data.
- [x] Every check in the current smoke is kept.
- [x] The unit suite and the UI suite can run at the same time.

**Done:** `pnpm test:ui` runs `playwright.config.ts`: `ui-tests/{chat, cut,
production, narration}.spec.ts`, every check of the old smoke kept (Production
as two tests: the review flow and Article import). `ui-tests/harness.ts` gives
each test its own backend, data directory and fixture model, and fails it on
any page error. The suite builds once, in global setup, with
`BORING_VIDEO_BUILD=ui` into `build-ui/` and `.svelte-kit-ui/`
(`scripts/build.mjs`, `svelte.config.js`, `server.mjs` read it), and
`bundle-skills.mjs` leaves an up-to-date bundle alone, so it no longer races
the unit suite's build of `build/`.
