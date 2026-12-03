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

- [ ] A Review Request raised by the review helper appears in the Inbox and clears when the user submits a Review on it.
- [ ] The helper reports each Review Point's Gate state from the manifest; it is passed only when all its Artifacts have current Approvals.
- [ ] Intermediate Artifacts never affect a Gate; Revisions are possible at any time.
- [ ] Agent messages for Reviews and Review Requests state the Gate state.
- [ ] The Boring Video skills (except video-cut) no longer write approval fields and check the Gate through the helper before writing past a Review Point.
- [ ] `pnpm test` and `pnpm check` pass.

## Comments
