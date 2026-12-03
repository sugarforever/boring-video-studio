---
status: accepted
---

# Review state lives in the Production's files, not the app's database

Comments, Threads, Reviews and Approvals are stored as files inside the
Production's folder: one file per Thread and one review manifest. The app only
reads and writes those files, and may keep a rebuildable index to make queries
fast. We chose this so that a Production can be copied, kept in git, and
continued in Codex or Claude Code with all its feedback visible. It also follows
the rule that every fact has one home.

## Considered options

- **Files in the Production folder (chosen).**
- **The app's database.** Faster to query and easier to build the UI on, but the
  feedback is invisible outside the app, and Approval would live in two places
  (the database and the Artifact).
- **Database first, with an exported copy for outside agents.** Rejected because
  two copies would drift.

## Consequences

- Approval is recorded only in the review manifest. The Boring Video skills stop
  writing their own approval fields (`status: approved`, `approved_digest` in
  Artifact frontmatter, the scene review statuses in the project manifest, and
  video-cut's scene `approved` status in `cut-project.json`).
  Any review state an Artifact shows is generated from the manifest.
- The skills and the app share one file format for review state, and both must
  follow it.
