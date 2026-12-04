# 08: Show what changed since the Reviewed Version

**What to build:** When the user returns to a text Artifact that changed since
their Reviewed Version, they first see the difference between that version and
the current one, then the full Artifact. Beside the difference they see which of
their Threads the Revision addressed: Threads the agent replied to since the
last Review, and Threads that became Outdated. An Artifact never reviewed shows
in full with no difference.

**References:** `.scratch/production-review/spec.md` (User Stories 54–55;
Implementation Decisions: Review store, Text viewer);
`docs/contexts/production/GLOSSARY.md` (Reviewed Version, Outdated).

**Blocked by:** 06 (Collect Draft Comments into a Review with a Verdict).

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test` through the Production HTTP API (submit
a Review, rewrite the Artifact as the agent would, then read the difference and
the addressed Threads); `pnpm check`.

- [x] The Reviewed Version's content is kept so the difference can be shown after the file changes.
- [x] Returning to a changed Artifact shows the difference from the Reviewed Version first.
- [x] Threads replied to by the agent or made Outdated since the last Review are listed as addressed.
- [x] An Artifact without a Reviewed Version shows no difference.
- [x] `pnpm test` and `pnpm check` pass.

## Comments

Reverified during handoff with 243 passing tests, a clean typecheck, and
the UI smoke test. A final-newline-only revision now shows a difference.
Very large rewrites display the changed span as a replacement if the diff
reaches its memory budget.

### Implementation notes (2026-12-04)

- **Keeping the Reviewed Version.** Submitting a Review writes the content of
  each covered text Artifact to `review/versions/<sha256><ext>` in the
  Production folder (ADR 0002), verified against its digest and never
  rewritten. When the agent revises a file while a Draft Comment waits, the
  version the Draft Comment was written against is held in the app index
  (`draft_versions`, beside `draft_comments`, pruned with them) so the kept
  version is still the one the user reviewed. A Review naming a version that is
  neither current nor held by a Draft Comment keeps nothing; the difference then
  reports `kept: false` and the UI says the reviewed version was not kept.
- **Difference.** `$lib/diff.ts`: Myers' line diff with three lines of context
  per hunk, deletions before additions within a change. Checked against an LCS
  oracle on 5,000 random inputs (rebuilds both sides, minimal).
- **API.** `GET /api/productions/[id]/artifacts/[artifactId]/changes` returns
  `{ reviewedVersion?, current?, changed, kept?, hunks, addressed }`. Never
  reviewed: `{ changed: false, hunks: [], addressed: [] }`.
- **Addressed Threads.** Open Threads on the Artifact where the agent replied
  after the Reviewed Version's time, or whose words were in the Reviewed Version
  and are gone now (Outdated). Resolved Threads are not listed.
- **UI.** `ChangesSinceReview.svelte` sits above the Rendered/Source switch
  whenever the Artifact's digest differs from its Reviewed Version: the diff
  with old/new line numbers and +/− counts, collapsible, and the addressed
  Threads (Agent replied, Outdated); clicking one focuses its Thread card. It
  refreshes as Threads change.
- **Verification.** `tests/production-changes.spec.ts` (6 tests through the
  HTTP API and the review helper); `pnpm vitest run` 242/242; `pnpm check`
  0 errors and 0 warnings; `pnpm test:ui` gains the Article revision step (diff
  shown above the text, addressed Thread, click focuses it).
