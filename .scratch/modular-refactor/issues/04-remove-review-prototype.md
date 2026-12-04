# 04: Remove the review UX prototype

**What to build:** The throwaway review prototypes (`$lib/prototypes/`, the
`?prototype=review` mount on the chat page, `scripts/prototype-review.mjs`,
`desktop/prototype-review.cjs` and the `prototype:review` script) answered
their design question; Production's review UI is built. Remove them.

**References:** `spec.md`.

**Status:** ready-for-agent

**Verification (runnable):** `pnpm check`; `pnpm test:ui`.

- [x] No prototype code or script remains.
- [x] `pnpm check` and `pnpm test:ui` pass.

## Comments

Done. The production-review spec now points to git history for the
prototype's REVIEW-UX notes.
