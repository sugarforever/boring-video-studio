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

- [x] Selecting words in the rendered view and commenting creates one Thread file with the quoted words, context and version.
- [x] A Comment on the whole Artifact has no Anchor.
- [x] Sending a single Comment enqueues one agent message quoting the words and naming the Thread file.
- [x] A reply written by the review helper appears in the Thread; the helper's file format matches what the app writes.
- [x] The user can reply, resolve and reopen; the agent cannot resolve.
- [x] Highlights and margin Threads render for overlapping selections.
- [x] `pnpm test`, the browser smoke and `pnpm check` pass.

## Comments

**Implementation notes (2026-12-04).**

- Thread files: `review/threads/<tXXXXXXXX>.md`, with JSON-valued front matter
  (id, artifact, path, status, version, created, and quote/prefix/suffix when
  anchored). Comments are separated by `<!-- comment by=user|agent at=ISO -->`
  markers; a body line that looks like a marker is escaped with one more `\`.
  The format is documented in
  `skills/boring-video/boring-video/references/review-files.md`.
- The app (`app/src/lib/server/productions/threads.ts`) and the review helper
  (`skills/boring-video/boring-video/scripts/review.mjs`, Node, no dependencies)
  each implement the format. `app/tests/production-threads.spec.ts` keeps them in
  agreement with a round trip that includes marker-like lines.
- The helper has `threads [--json] [--artifact] [--status]` and `reply` only.
  Resolving is not a command, so the agent cannot do it (exit code 2).
- Anchors are over the Markdown source. The rendered view is mapped back by
  matching text nodes in order (`app/src/lib/text-anchors.ts`). A selection
  across nodes that starts or ends at a node edge takes in the adjacent inline
  markup on the same line, so the quote is `**reusable** procedure`, not
  `reusable** procedure`. Nodes whose text the renderer changed (entities) can't
  carry an Anchor.
- A Thread whose words no longer appear shows its quote struck through. Re-anchoring after
  edits belongs to ticket 06 (Change Sets).
- Layout: the Threads column sits beside the text when the view is at least
  820px wide (container query) and below it otherwise, which is the case at
  1280px with the agent panel open. Threads are polled every 3 s, so the agent's
  replies appear without a reload.
- Verification: `pnpm vitest run` gives 213/213; one run had a single failure
  that did not repeat in three reruns, and its name was lost from the output.
  `pnpm check` gives 0 errors and 0 warnings. `pnpm test:ui` passes; it covers
  selecting words, Comment, highlight, Thread, the helper reply showing as Agent,
  an overlapping Thread (one mark carrying both ids), and Resolve.
