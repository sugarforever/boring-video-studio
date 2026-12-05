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

- [x] The declaration lives in the skill package, is bundled with the app, and is documented for outside agents.
- [x] Artifacts are listed by kind and grouped by Review Point; Intermediate Artifacts are listed separately.
- [x] Each Artifact reports a version digest that changes when its file changes.
- [x] Writing, changing or deleting an Artifact file updates the open Production without a reload.
- [x] A declared Artifact the app has no special viewer for still appears and opens by its kind.
- [x] A text Artifact renders as formatted Markdown and exports as Markdown.
- [x] `pnpm test` and `pnpm check` pass.

## Comments

Implemented on `claude/production-01-agent-working-folder`, after ticket 02.

- **Declaration.** `skills/boring-video/boring-video/references/artifacts.json`
  (`boring-video/artifacts@1`) lists the four Review Points and every declared
  Artifact. Each entry gives a path, a kind, its inputs, its Review Point (or
  `null` for Intermediate) and its Starting Points. A `*` in a path matches
  exactly one segment, and each match is its own Artifact (`scenes/*/SCENE.md`
  becomes `scene:s01` and so on). `references/artifacts.md` documents the format
  for outside agents, and the boring-video SKILL.md points to it. The app reads
  the bundled copy (`BORING_VIDEO_SKILLS_DIR`), so a newer skill package needs no
  app change.
- **Declared Artifacts.**
  - What to Say: Topic, Article, Narration.
  - Picture: each Scene, as `scenes/<id>/SCENE.md` of kind `composition`.
  - Whole Video: `renders/*.mp4`.
  - Intermediate: Research, Storyline (`BEATS.md`), the Scene index, the
    Storyboard and the Publishing record.
  - Voiceover, Publishing Materials and covers are not declared yet. They wait
    for steps 4 and 5, when their paths are settled.
- **Catalog.** It lists only files that exist, in declaration order, with a
  SHA-256 digest for each. A Production with a Starting Point lists the
  Artifacts declared for that Starting Point. A folder opened without one lists
  every declared Artifact it holds. Files are checked for containment, so
  symlinks pointing outside the folder are skipped.
- **Routes.** `GET /api/productions/[id]/artifacts` returns the Artifact list.
  `GET /api/productions/[id]/files/[...path]` serves files inside the folder
  only: HTML and SVG are sandboxed, and `?download=1` makes it an Export with a
  UTF-8 filename.
- **UI.** The Artifact list is grouped by Review Point, with Intermediate
  Artifacts in their own group. It polls every 1.5 s while the agent works,
  every 4 s otherwise, and right after agent activity. Text renders read-only as
  Markdown: raw HTML is off, only http(s) links stay clickable, and images are
  shown as text. Every Artifact has an Export link. Other kinds show a
  placeholder until step 2.

Tests:
- `productions.spec.ts` adds three tests:
  - Artifacts grouped as they are written, a changed digest after a revision,
    deleted files disappearing, and undeclared files ignored;
  - a folder opened without a Starting Point;
  - Markdown read and Export, sandboxed HTML, and path traversal refused.
- The UI smoke writes `TOPIC.md` and a Scene into the Production folder. They
  appear without a reload, the Topic renders as Markdown, and the Scene shows
  its placeholder.
- Full suite: 32 files, 208 tests pass. `pnpm check` reports 0 errors.
  `pnpm test:ui` passes.
