# 04: Comment on selected text, send it alone, and discuss it in a Thread

**What to build:** In the rendered view of a text Artifact the user selects any
run of words, lines or paragraphs and writes a Comment; a Comment can also be
made on the Artifact as a whole. The selection is highlighted with its Thread in
the margin, and overlapping Comments stay distinguishable. Each Comment starts a
Thread stored as its own file in the Production folder, holding the Anchor
(quoted words with surrounding context) and the version it was written against.
The user sends the Comment to the agent on its own; it reaches the agent as one
queued message that quotes the words and points to the Thread file. The agent
replies in the Thread through a review helper shipped with the skill package
(Node, no Python), and the reply appears in the margin. The user can reply, and
only the user marks a Thread Resolved or reopens it. Threads can be filtered by
open and resolved.

**References:** `.scratch/production-review/spec.md` (User Stories 24–25,
29–37, 85; Implementation Decisions: Review store, Anchors, Review helper,
Agent bridge); `docs/adr/0002-review-state-lives-in-production-files.md`;
`docs/contexts/production/GLOSSARY.md` (Comment, Anchor, Thread).

**Blocked by:** 03 (Declare Artifacts in the skill package and list them in the
Production).

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test` through the Production HTTP API (Thread
files written, message recorded by the faked agent, a reply written by the
review helper read back by the app); browser smoke: select words in a rendered
Article and comment; `pnpm check`.

- [ ] Selecting words in the rendered view and commenting creates one Thread file with the quoted words, context and version.
- [ ] A Comment on the whole Artifact has no Anchor.
- [ ] Sending a single Comment enqueues one agent message quoting the words and naming the Thread file.
- [ ] A reply written by the review helper appears in the Thread; the helper's file format matches what the app writes.
- [ ] The user can reply, resolve and reopen; the agent cannot resolve.
- [ ] Highlights and margin Threads render for overlapping selections.
- [ ] `pnpm test`, the browser smoke and `pnpm check` pass.

## Comments
