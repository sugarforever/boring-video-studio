# 07: Gates, Review Requests and the Inbox

**What to build:** When the agent finishes the Artifacts of a Review Point, or a
Revision, it raises a Review Request through the review helper, and the Request
appears in the user's Inbox, which lists every Review Request across the
Production. The Artifacts of a Review Point come to the user together. The
first time the agent reaches a Review Point it does not move past it until
every Artifact of that Review Point has a current Approval; Intermediate
Artifacts never hold it back, and Revisions are never blocked. The agent learns
the Gate state with every Review and Review Request message and reads it
through the helper. The Boring Video skills stop writing their own approval
fields (such as `status: approved` and `approved_digest` in frontmatter and the
scene review statuses), and their review instructions are rewritten around
Review Points, Threads and the review helper. Video-cut is left for step 6.

**References:** `.scratch/production-review/spec.md` (User Stories 46–48, 50,
53, 56; Implementation Decisions: Gate, Inbox, Review helper, Skill package
changes); `docs/adr/0002-review-state-lives-in-production-files.md`;
`docs/adr/0004-app-knows-artifact-kinds-not-stages.md`;
`docs/contexts/production/GLOSSARY.md` (Review Point, Gate, Review Request,
Inbox).

**Blocked by:** 06 (Collect Draft Comments into a Review with a Verdict).

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test` through the Production HTTP API (a
Review Request raised by the helper reaches the Inbox; the helper reports a
Review Point closed until all its Artifacts are approved and open afterwards;
Intermediate Artifacts do not affect it); skill frontmatter and reference links
checked; `pnpm check`.

- [x] A Review Request raised by the review helper appears in the Inbox and clears when the user submits a Review on it.
- [x] The helper reports each Review Point's Gate state from the manifest; it is passed only when all its Artifacts have current Approvals.
- [x] Intermediate Artifacts never affect a Gate; Revisions are possible at any time.
- [x] Agent messages for Reviews and Review Requests state the Gate state.
- [x] The Boring Video skills (except video-cut) no longer write approval fields and check the Gate through the helper before writing past a Review Point.
- [x] `pnpm test` and `pnpm check` pass.

## Comments

**Implementation notes (2026-12-04).**

- Review Requests: the agent raises them with
  `review.mjs request <artifact id or path>... [--note]` or
  `request --review-point <id>`. Each one is a file,
  `review/requests/<qXXXXXXXX>.json`, holding the Artifacts with their digests
  when raised. The manifest stays app-written: the app records answered Requests
  under `answered`.
- When a Request is answered: once every Artifact it names has been reviewed
  since it was raised, in one Review or several, whatever the Verdict. The
  Inbox (`GET /api/productions/:id/inbox`) lists the Requests not yet answered.
- Gates:
  - When one passes: the first time every Artifact declared for the Review
    Point (for the Production's Starting Point) is present and has a current
    Approval. A declared Artifact that doesn't exist yet keeps the Gate closed.
  - Where it is recorded: the app records the pass in the manifest's `gates`
    on submit, and it is never removed, so Revisions never reopen a Gate.
  - Intermediate Artifacts are not part of any Gate.
  - Where it is reported: the helper's `gates [--json]` and the catalog's
    `gates` field report each Review Point as passed or closed, how each
    present Artifact's Approval stands (current, stale, none), and which
    declared Artifacts are missing.
- Messages:
  - Every Review message to the agent ends with one line per Review Point:
    passed, or closed and waiting for what.
  - It also names any Review Request the Review answered.
  - The helper's `request` output repeats the Gates.
- The helper now computes the catalog itself (declaration, `*` expansion,
  SHA-256), the same way the app does; the tests run both against the same
  files.
- Fixed along the way: Threads created by one Review shared one `createdAt`,
  so their order was random, which made a ticket 06 test intermittent. They now
  take their Draft Comments' times, strictly increasing.
- Skill package:
  - New `boring-video/references/review-points.md` covers Review Points,
    Gates, when to check them, raising a Review Request and stopping, and
    working outside a Production. `review-files.md` documents Requests,
    `gates`, `answered` and the new commands.
  - Removed `status: approved|draft`, `approved_at` and `approved_digest` from
    the router, develop-topic, to-article, to-spec-beats and to-narration.
    Lineage digests are now plain SHA-256 of the parent file.
  - Scene author-approval status is gone from `SCENE.md`. A scene's Approval
    binds to `SCENE.md`, which records its review-input digests, so a change
    to any input makes it Stale.
  - The record-narration acceptance step now goes through How It Sounds.
- Behaviour change in the skills, following spec stories 46–48: Topic,
  Article, Storyline and Narration are drafted in one pass and reviewed
  together at What to Say. develop-topic no longer forbids writing the Article
  before the Topic is approved. Any edit to an approved file makes its Approval
  Stale; there is no longer a "non-material edit" exception.
- Video-cut is unchanged (step 6).
- Verification:
  - `pnpm vitest run` gives 236/236, with 7 new tests in
    `app/tests/production-gates.spec.ts`; the helper is run as an outside agent
    would.
  - `pnpm check` gives 0 errors and 0 warnings.
  - `pnpm test:ui` passes; it covers a helper-raised Request shown in the
    Inbox and the What to Say Gate shown as "Not passed".
  - All relative links in the skill package's 48 Markdown files resolve.
