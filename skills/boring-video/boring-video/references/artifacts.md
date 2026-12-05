# Artifact declaration

[`artifacts.json`](artifacts.json) declares the files this skill package writes in a Production folder, so that Boring Video Studio and outside agents agree on what each file is. The app reads it to list a Production's Artifacts; it never hard-codes the skills' stages. Vocabulary: `docs/contexts/production/GLOSSARY.md` in the Boring Video Studio repository.

## Shape

- **`reviewPoints`**: the four places where the user's judgment holds the agent back, in order: What to Say, How It Sounds, Picture, Whole Video.
- **`artifacts`**: one entry per kind of file:
  - **`id`**: a stable name used by `inputs` and by review records.
  - **`path`**: relative to the Production folder, `/`-separated. A `*` matches exactly one path segment, and each match is its own Artifact: `scenes/*/SCENE.md` declares one Scene per scene folder.
  - **`kind`**: how the app shows it: `text`, `composition`, `audio`, `video`, `image`, or `record` for structured data.
  - **`inputs`**: the `id`s of the Artifacts it is made from. When an input changes, Approvals that depend on it can become Stale.
  - **`reviewPoint`**: the Review Point it belongs to, or `null` for an Intermediate Artifact, which never holds the agent back but can still be opened and commented on.
  - **`startingPoints`**: the Starting Points (`topic`, `article`) whose Productions make it.

## Rules for the skills

- Write each Artifact at its declared path and keep that path through revisions; revise in place.
- A Scene is its `scenes/<scene-id>/SCENE.md` package, which links to its composition (see [scene-review.md](scene-review.md)).
- A rendered Video goes under `renders/` as an MP4.
- When a skill adds a kind of file the user should review, declare it here in the same change.
