# Markdown artifact review

Planning artifacts use stable canonical paths. Scenes use a `SCENES.md` index and one `scenes/<scene-id>/SCENE.md` per scene under [the scene artifact contract](scene-review.md). Update each file in place; do not create version-suffixed copies such as `BEATS-v2.md`, `NARRATION-final.md`, or competing copies of the planning document. Scene HTML and its review entry point are executable project artifacts governed by [the scene review contract](hyperframes-review-project.md). The canonical path is the current version, Git records history, and the artifact digest records machine-readable lineage.

## Present for review

After creating or changing an artifact:

1. Recompute its digest and propagate any required stale state or source digest changes.
2. Present the Markdown through the host's native file view. In Codex, open the exact `.md` file with `open_in_codex`; otherwise provide a clickable absolute-path link supported by the host.
3. Use the source or diff review surface for line comments. Apply accepted feedback to the same Markdown file and present the refreshed file or diff.

In a Boring Video Studio Production, the user reads the file in the app, comments on its words in Threads, and approves it there. Answer each Thread with the review helper and revise the same file ([review files](review-files.md)).

Presentation does not record approval. Only the user's Approve does, in the review manifest; never write approval metadata. Raise a Review Request when a Review Point's Artifacts are ready ([Review Points and Gates](review-points.md)).

## Rendered evidence

When a planning decision needs pixels or media, keep the decision in Markdown and reference the evidence from it:

- embed inspectable images with Markdown image syntax;
- link audio, video, or a HyperFrames project from the relevant section;
- identify the project revision and scene, frame, state, or timestamp that produced the evidence;
- refresh stale evidence after a source or design change.

For scene playback and its technical review, follow [the shared scene review gate](hyperframes-review-project.md#scene-review-gate); the Markdown presentation criterion below does not replace it.

## Completion criterion

The review handoff is complete when the canonical Markdown exists, its stored digest matches its current contents, every required section and evidence reference is present, and the current file has been presented through a supported host branch.
