# 06: Collect Draft Comments into a Review with a Verdict

**What to build:** Instead of sending a Comment alone, the user adds it as a
Draft Comment to their pending Review. The pending Review can span several
Artifacts, survives closing the app, is never visible to the agent, and Draft
Comments can be discarded. The user submits it with one Verdict (Approve,
Request Changes, or Comment only) and an optional summary. Submitting records
the Review in the Production's review manifest, turns the Draft Comments into
Threads, and sends the agent one queued message carrying every Comment, the
Verdict and the summary. Approve records an Approval for each reviewed Artifact,
bound to the digest of the version reviewed, and sets it as that Artifact's
Reviewed Version. When an approved Artifact's content changes, its Approval
shows as Stale. Only the user's Approve creates an Approval.

**References:** `.scratch/production-review/spec.md` (User Stories 38–42, 45,
51; Implementation Decisions: Review store, Approval and Stale, Agent bridge);
`docs/adr/0002-review-state-lives-in-production-files.md`;
`docs/contexts/production/GLOSSARY.md` (Draft Comment, Review, Verdict,
Reviewed Version, Approval).

**Blocked by:** 04 (Comment on selected text, send it alone, and discuss it in
a Thread).

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test` through the Production HTTP API
(pending Review across Artifacts and restart, each Verdict, manifest contents,
one recorded agent message, Stale after the file changes); browser smoke: add
Draft Comments on two passages and submit them as one Review; `pnpm check`.

- [x] Draft Comments persist across restart and never reach the agent or the Thread files before submission.
- [x] One pending Review can hold Draft Comments on several Artifacts; drafts can be discarded.
- [x] Submitting writes the Review to the manifest and sends exactly one agent message with all Comments and the Verdict.
- [x] Approve records an Approval bound to the reviewed digest and sets the Reviewed Version; Request Changes and Comment only do not approve.
- [x] Changing an approved Artifact's file makes its Approval Stale.
- [x] The agent and the review helper cannot create an Approval.
- [x] `pnpm test`, the browser smoke and `pnpm check` pass.

## Comments

**Implementation notes (2026-12-04).**

- Where Draft Comments live: the app's own database (`productions.sqlite`,
  table `draft_comments`), not the Production folder. The folder is the
  agent's working folder, so a draft kept there would be visible to it. ADR
  0002 covers submitted review state, which stays in files. Draft Comments are
  keyed by the Production's index id, so drafts are lost if the index is
  rebuilt from the folders.
- Submitted state lives in `review/manifest.json` (`boring-video/review@1`):
  Reviews, Approvals and the Reviewed Version of each Artifact.
  - The app is its only writer. Writes are serialized per folder, and the file
    is replaced atomically.
  - If the manifest can't be read, the app refuses to overwrite it and returns
    `PRODUCTION_REVIEW_UNREADABLE`.
  - The format is documented in
    `skills/boring-video/boring-video/references/review-files.md`.
- What a Review covers: the Artifacts the client names with the digest it
  showed, plus every Artifact that has a Draft Comment (at the draft's
  version). The UI always includes the Artifact on screen.
  - Approve is refused with 409 if any covered Artifact changed since that
    digest, so an Approval only ever binds to a version the user saw.
  - Request Changes and Comment only need at least one Draft Comment or a
    summary.
- Approvals also record the input Artifacts' digests (`inputs`), but in this
  step Stale only compares the Artifact's own digest. Propagation through
  inputs is step 3.
- Approvals come only from the user's Approve. The review helper has no
  approve command (exit 2), and the agent is told never to write approvals.
  The skill-side approval fields are removed in ticket 07.
- UI:
  - The Comment box offers "Add to Review" (the default) and "Send Comment"
    (sends it alone, now).
  - Draft Comments show as Pending cards with Discard, and as dashed
    underlines in the text.
  - The header's "Review" button shows the draft count and opens "Finish your
    Review": drafts grouped by Artifact, the summary, the Verdict, Submit,
    and Discard Review.
  - The Artifact list and the view header show Approved, or Stale / Approval
    Stale.
- Verification: `pnpm vitest run` gives 229/229, with 9 new tests in
  `app/tests/production-reviews.spec.ts`. `pnpm check` gives 0 errors and 0
  warnings. `pnpm test:ui` passes; it covers Draft Comments on the Article and
  on the whole Topic, files untouched before submit, one Request Changes Review
  (manifest and two Threads), then Approve, then Stale after a rewrite.
