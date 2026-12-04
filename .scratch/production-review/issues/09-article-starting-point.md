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

- [x] Pasted text and a Markdown file both start a Production from an Article, with the text preserved verbatim.
- [x] "Use as is" records an Approval marked as provided by the user and tells the agent to continue to the Narration.
- [x] "Adapt first" records no Approval and tells the agent to adapt the Article and request a review.
- [x] The Article skill reference describes both paths.
- [x] `pnpm test` and `pnpm check` pass.

## Comments

### Implementation notes (2026-12-04)

- The New Production form takes pasted Markdown or a UTF-8 Markdown file and
  requires a choice before submission. The app writes `content/ARTICLE.md`
  without editing it and keeps the choice in `production.json` and `BRIEF.md`.
- Use as is records an Approval with `source: "user-provided"` and the
  imported Article's digest. Adapt first sends the agent to adapt the Article
  and request review before writing the Storyline and Narration.
- The [Article import reference](../../../skills/boring-video/boring-video/references/article-import.md)
  guides both paths. The API tests cover the saved Article, Approval and
  initial agent message. The UI smoke test imports through both controls
  and checks the written text, including a Markdown file with BOM and CRLF.
- Verified with Node 24.22.1: `pnpm test` 246/246, `pnpm check` 0 errors
  and 0 warnings, and `pnpm test:ui` passed.
