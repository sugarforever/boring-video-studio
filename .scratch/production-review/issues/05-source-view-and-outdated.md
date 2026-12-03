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

- [ ] A Thread made in the rendered view shows at the same words in the source view, and the reverse.
- [ ] After a Revision that keeps the quoted words, the Thread follows them, including when text before them changed.
- [ ] After a Revision that removes or rewrites them, the Thread is Outdated and shows its original quote.
- [ ] Repeated phrases resolve to the right occurrence using the surrounding context.
- [ ] `pnpm test`, the browser smoke and `pnpm check` pass.

## Comments
