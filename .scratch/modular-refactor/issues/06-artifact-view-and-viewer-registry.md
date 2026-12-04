# 06: Split the Artifact view; a viewer per Artifact kind

**What to build:** `ArtifactView.svelte` (680 lines) splits into the text
document (render, highlights, selection to Anchor), the Comment composer and
the Threads sidebar. A registry maps each Artifact kind to its viewer, so
roadmap step 2 adds composition and video viewers without touching the text
viewer (ADR 0004).

**References:** `spec.md`; `docs/adr/0004-app-knows-artifact-kinds-not-stages.md`.

**Blocked by:** 03.

**Status:** ready-for-agent

**Verification (runnable):** `pnpm check`; `pnpm test:ui` (the Production
review walk-through) passes unchanged.

- [ ] The three parts are separate components.
- [ ] Artifacts render through a kind → viewer registry.
- [ ] `pnpm check` and `pnpm test:ui` pass.
