# 09: Start a Production from an Article, with the import choice

**What to build:** The user starts a Production from their own Article by
pasting it or choosing a Markdown file. At import they choose: use it as is, or
have the agent adapt it first. Used as is, the Article is written into the
Production unchanged and the import counts as its Approval, recorded in the
review manifest as provided by the user, so the agent goes straight on to the
Narration. Adapted, the agent revises it for video and raises a Review Request,
and it is reviewed like any other Artifact. Either way the Article stays the
content master: later Artifacts may not add claims it does not make. The
Article skill reference supports both paths.

**References:** `.scratch/production-review/spec.md` (User Stories 3–5;
Implementation Decisions: Production store, Approval and Stale, Skill package
changes); `docs/contexts/production/GLOSSARY.md` (Starting Point, Article,
Approval).

**Blocked by:** 06 (Collect Draft Comments into a Review with a Verdict).

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test` through the Production HTTP API (both
import choices: Article file contents, manifest Approval marked as provided by
the user or absent, the message sent to the agent); `pnpm check`.

- [ ] Pasted text and a Markdown file both start a Production from an Article, with the text preserved verbatim.
- [ ] "Use as is" records an Approval marked as provided by the user and tells the agent to continue to the Narration.
- [ ] "Adapt first" records no Approval and tells the agent to adapt the Article and request a review.
- [ ] The Article skill reference describes both paths.
- [ ] `pnpm test` and `pnpm check` pass.

## Comments
