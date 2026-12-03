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

- [ ] Draft Comments persist across restart and never reach the agent or the Thread files before submission.
- [ ] One pending Review can hold Draft Comments on several Artifacts; drafts can be discarded.
- [ ] Submitting writes the Review to the manifest and sends exactly one agent message with all Comments and the Verdict.
- [ ] Approve records an Approval bound to the reviewed digest and sets the Reviewed Version; Request Changes and Comment only do not approve.
- [ ] Changing an approved Artifact's file makes its Approval Stale.
- [ ] The agent and the review helper cannot create an Approval.
- [ ] `pnpm test`, the browser smoke and `pnpm check` pass.

## Comments
