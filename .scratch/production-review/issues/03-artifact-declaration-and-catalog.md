# 03: Declare Artifacts in the skill package and list them in the Production

**What to build:** The Boring Video skill package ships a machine-readable
Artifact declaration for the Topic and Article Starting Points: each Artifact
file the skills write, its kind, its declared inputs, and its Review Point
(What to Say, How It Sounds, Picture, Whole Video) or none for an Intermediate
Artifact such as the Storyline or Storyboard. The app reads the declaration
from the bundled skills, never hard-coding Stages, and lists the Production's
Artifacts grouped by Review Point with Intermediate Artifacts shown apart.
Artifacts appear and update as the agent writes them, without a reload. A text
Artifact opens in a rendered, read-only Markdown view and can be exported as
Markdown.

**References:** `.scratch/production-review/spec.md` (User Stories 14–19, 22;
Implementation Decisions: Artifact declaration, Artifact catalog, Text viewer);
`docs/adr/0004-app-knows-artifact-kinds-not-stages.md`;
`docs/contexts/production/GLOSSARY.md` (Artifact, Review Point, Intermediate
Artifact, Stage, Export).

**Blocked by:** 02 (Create and open Productions and talk to their agent).

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test` through the Production HTTP API with
Artifact files written into a real temporary Production folder; `pnpm check`.

- [ ] The declaration lives in the skill package, is bundled with the app, and is documented for outside agents.
- [ ] Artifacts are listed by kind and grouped by Review Point; Intermediate Artifacts are listed separately.
- [ ] Each Artifact reports a version digest that changes when its file changes.
- [ ] Writing, changing or deleting an Artifact file updates the open Production without a reload.
- [ ] A declared Artifact the app has no special viewer for still appears and opens by its kind.
- [ ] A text Artifact renders as formatted Markdown and exports as Markdown.
- [ ] `pnpm test` and `pnpm check` pass.

## Comments
