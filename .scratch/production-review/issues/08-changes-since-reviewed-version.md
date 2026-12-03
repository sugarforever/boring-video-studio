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

- [ ] The Reviewed Version's content is kept so the difference can be shown after the file changes.
- [ ] Returning to a changed Artifact shows the difference from the Reviewed Version first.
- [ ] Threads replied to by the agent or made Outdated since the last Review are listed as addressed.
- [ ] An Artifact without a Reviewed Version shows no difference.
- [ ] `pnpm test` and `pnpm check` pass.

## Comments
