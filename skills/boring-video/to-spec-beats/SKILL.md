---
name: to-spec-beats
description: Use when a complete content article needs to be reorganized into the factual and narrative architecture for a narrated video.
---

# To spec beats

Turn a complete `content/ARTICLE.md` into `BEATS.md`: the video's factual and narrative spine. The article owns what the work says; this pass decides what the viewer learns when. Later passes decide spoken wording and visuals.

## Process

1. Read `content/ARTICLE.md`, `content/TOPIC.md` when it exists, and the evidence needed to preserve their boundaries. Recompute the article's SHA-256 and check that its `source_digest` matches the current topic, so the beats follow the current content. `BEATS.md` is Intermediate: it never waits for approval ([Review Points and Gates](../boring-video/references/review-points.md)). When a user brings a complete article from outside this workflow, first place or adapt it as `content/ARTICLE.md` using the external-source contract from `/boring-video`; a separate topic contract is not required retroactively. For an [Article imported by Studio](../boring-video/references/article-import.md), use the Article already in the Production and its exact digest. Its provenance is recorded in `production.json` and `BRIEF.md`.
2. Inherit the audience, thesis, and scope from the article and topic contract when present. Define only the audience's prior knowledge, desired change in understanding, target duration, and the video's selection from that scope.
3. Build the reverse-iceberg arc: hook in viewer language, value or answer by beat two, then evidence, mechanism, implications, and close. Reorder, compress, or omit article material for the medium while preserving meaning and boundaries.
4. Give every beat one cognitive job. Split beats that require two independent realizations; remove beats whose job does not trace to the thesis.
   - Keep visual treatments, camera moves, animation, composition, and scene elements out of beats. Record only content facts needed by later stages. A visual idea discovered here moves to `SCENES.md`; it does not become part of the beat contract.
5. Write `BEATS.md` beside `content/` using this shape:

```markdown
---
source: content/ARTICLE.md
source_digest: sha256:<SHA-256 of content/ARTICLE.md>
artifact_digest: sha256:<digest>
audience: ...
thesis: ...
viewer_shift: ... → ...
target_duration: ...
---

## B01 — Title
- job: What changes in the viewer's understanding
- claim: The factual statement this beat establishes
- source: Article heading or passage that establishes it
- evidence: Source or experiment already selected by the article
- setup: Prior beat knowledge this depends on
- handoff: Question or tension passed forward
- duration: Rough narration budget

Notes needed to write this beat accurately.
```

Compute `artifact_digest` as SHA-256 of the complete beats file after removing only the `artifact_digest:` line. Any later stage must recompute it rather than trust the stored value.

6. Audit the complete file: every material claim and viewpoint traces to the article, every dependency points backward, the thesis lands by beat two, and the duration budgets fit the target.

When the video structure exposes a missing fact, viewpoint, argument step, or conclusion, return it to `content/ARTICLE.md`. If resolving it changes a locked topic decision, revise `content/TOPIC.md` as well, then propagate the change forward and refresh the source digests. Do not patch a content gap inside `BEATS.md`.

Beat IDs are stable interfaces. Preserve them through revisions and assign a new ID when inserting a beat.

Before presenting `BEATS.md` or any later revision, follow [`../boring-video/references/markdown-review.md`](../boring-video/references/markdown-review.md). Present the authoritative Markdown for content-structure review: Comments on it settle the learning arc, claims, evidence, and duration budget, but never visual execution.

`BEATS.md` is complete when another writer can draft the narration without inventing content, every beat is a medium-specific arrangement of the article rather than a new argument, and the Markdown review completion criterion is satisfied.
