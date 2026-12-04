# 05: Source view with shared Anchors, and Outdated Threads

**What to build:** The user switches a text Artifact between its rendered view
and its Markdown source. A Thread made in either view appears at the same words
in the other, and the user can comment from the source view too. When the agent
revises the Artifact, Threads whose quoted words still appear follow them to
their new place; Threads whose words were removed or rewritten are marked
Outdated and keep showing the words they were written against. Threads can be
filtered by Outdated.

**References:** `.scratch/production-review/spec.md` (User Stories 23, 26–28,
36; Implementation Decisions: Anchors, Text viewer);
`docs/contexts/production/GLOSSARY.md` (Anchor, Outdated).

**Blocked by:** 04 (Comment on selected text, send it alone, and discuss it in
a Thread).

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test` through the Production HTTP API
(rewrite the Artifact file as the agent would, then read Thread positions and
Outdated state); browser smoke: a Thread made in the rendered view shows at the
same words in the source view; `pnpm check`.

- [x] A Thread made in the rendered view shows at the same words in the source view, and the reverse.
- [x] After a Revision that keeps the quoted words, the Thread follows them, including when text before them changed.
- [x] After a Revision that removes or rewrites them, the Thread is Outdated and shows its original quote.
- [x] Repeated phrases resolve to the right occurrence using the surrounding context.
- [x] `pnpm test`, the browser smoke and `pnpm check` pass.

## Comments

**Implementation notes (2026-12-04).**

- Anchoring lives in one pure module, `app/src/lib/anchors.ts` (`anchorFor`,
  `locate`), used by the server and the viewer, so both place a Thread the same
  way. The DOM mapping stays in `app/src/lib/text-anchors.ts`.
- `GET /api/productions/:id/threads` adds two computed fields to each Thread,
  neither stored in the Thread file: `outdated`, and `at` (`{start, end}` in the
  current source) when the Thread isn't Outdated. A new Comment is checked with
  the same `locate`.
- How `locate` chooses: of all occurrences of the quote, it takes the one whose
  surrounding text best matches the remembered prefix and suffix. An empty
  prefix or suffix counts as a match at the start or end of the text.
- When a Thread is Outdated: when the quote is gone, or when every remaining
  occurrence shares none of the context. A Comment never jumps to the same
  words elsewhere: if its own "reusable" is deleted, it does not move to
  another "reusable".
- Source view: one row per line, with line numbers drawn in CSS (`attr()`), so
  they are neither text nodes nor selectable. Each line maps straight back to
  the source, so selecting and highlighting reuse the rendered view's code. A
  selection across lines does not take in the line breaks around it.
- An Outdated Thread shows an "Outdated" badge and its original quote, not
  struck through. The Outdated filter shows open Outdated Threads; each tab
  shows its count.
- Not done: the review helper's `threads` output does not yet say which
  Threads are Outdated (that would mean a third implementation of `locate` in
  the skill package). Agents see the quote and can check the text themselves.
- Fixed along the way: the app's global stylesheet already had a `.source`
  rule, which pulled the source view out of its column. The class is now
  `source-view`, and the smoke checks the layout.
- Verification: `pnpm vitest run` gives 220/220, with 7 new tests in
  `app/tests/production-anchors.spec.ts`. `pnpm check` gives 0 errors and 0
  warnings. `pnpm test:ui` passes; it covers the same Threads in the source
  view, a Comment made in the source view showing in the rendered view, and an
  Outdated Thread after a rewrite, with its badge, the filter and the original
  quote.
