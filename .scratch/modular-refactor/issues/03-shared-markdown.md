# 03: One safe Markdown renderer

**What to build:** The chat page, the agent panel and the Artifact view each
carry a copy of the same safe Markdown rendering: no raw HTML, images shown as
their text, only web links clickable (`rel="noopener noreferrer"`), other links
reduced to their text. One `$lib/markdown.ts` replaces the three copies; the
chat page's extra allowed links and the Artifact view's links opening in a new
tab become options.

**References:** `spec.md`.

**Status:** ready-for-agent

**Verification (runnable):** tests of the renderer's link, image and HTML
policy; `pnpm vitest run`; `pnpm check`; `pnpm test:ui`.

- [x] `$lib/markdown.ts` renders with the policy above, tested.
- [x] The three copies are gone.
- [x] `pnpm vitest run`, `pnpm check` and `pnpm test:ui` pass.

## Comments

Done. `$lib/markdown.ts` exports `renderMarkdown(content, { newTab?,
allowedLinks? })` and `escapeHtml`, tested in `app/tests/markdown.spec.ts`.
markdown-it already refuses `javascript:` and `file:` link targets at parse
time and leaves their source text; that is tested too.
