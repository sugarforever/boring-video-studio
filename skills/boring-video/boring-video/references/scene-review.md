# Review one scene at a time

Each scene is a separate review artifact at `scenes/<scene-id>/SCENE.md`. Keep its stable ID and path through revisions. `SCENES.md` is the film-level index and continuity map; it links to the scene artifacts and records their artifact digests. All scenes use one shared HyperFrames project.

## Scene artifact

Include these sections in each `SCENE.md`:

- **Scene contract:** the fields required by [scene-format.md](../../to-scenes/references/scene-format.md), including beat IDs and narration anchors.
- **Narration:** the full spoken text for this scene, inline and in speaking order, with its stable paragraph anchors. Canonical `NARRATION.md` owns the text; refresh this excerpt after accepted edits. If an anchor spans scenes, identify the exact excerpt and its ownership at the boundary.
- **HTML:** a relative link to the actual scene composition `.html` in the shared project and its scene-scoped Studio playback entry. Keep its referenced assets available. The source must be inspectable and the scene playable independently of the whole film.
- **Evidence:** rendered proof images or media, state IDs, project revision, and pending audio or timing limitations.
- **Review:** the technical/content review decision defined by the shared scene review gate, and the digests of the review inputs listed under Approval scope. Author approval is not recorded here: the user approves each scene in Boring Video Studio.

Record source beats and narration digests, owned narration anchors, HTML path and digest, shared project revision, and `artifact_digest`. Compute the artifact digest from the entire `SCENE.md` excluding only its `artifact_digest:` line. Refresh the scene digests in the index before recomputing the index digest; downstream stages validate both.

## HTML handoff

`/to-scenes` finishes each scene under [the shared delivery and review contract](hyperframes-review-project.md#scene-delivery) at its lasting production path. `/to-storyboard` maps those existing compositions to frames and plans remaining work without changing HTML. Reuse an existing composition through canonical `src` and status fields when the loaded HyperFrames contract permits; otherwise retain its source path in the frame's narrative body and leave the frame `outline`. A split or regrouped frame must identify the source compositions it draws from.

`/to-video` mounts those compositions, implements planned boundary transitions and whole-film mastering, and advances statuses after the required checks. Scene-internal changes return to `/to-scenes`; build new assembly HTML only for planned wrappers or joins. Refresh affected artifacts when their review inputs change.

## Present and revise

Present each scene artifact as its own clickable file or native artifact view. Follow [markdown-review.md](markdown-review.md) for the Markdown surface and use Studio for playback. A combined player aids navigation; each scene artifact remains separately accessible.

Apply narration feedback to canonical `NARRATION.md` first, then refresh excerpts and lineage. Apply visual feedback to the owning composition. Refresh affected evidence and digests, then update the index.

### Approval scope

Each scene is its own Artifact of the **Picture** Review Point, and the user approves it on its own in Boring Video Studio ([Review Points and Gates](review-points.md)). That Approval binds to the bytes of `SCENE.md`. So that it also covers everything the user saw, record in `SCENE.md` the digest of each scene-specific review input: the scene contract, the exact anchored narration excerpt, the HTML bytes, a path-to-content-digest map of every dependency used by that scene (including transitive CSS, JavaScript, fonts, assets, and audio), and the displayed evidence and declared review limitations. A change to any of them then changes `SCENE.md` and makes its Approval Stale. A changed shared dependency changes every scene whose dependency map contains it. Use the same input digests to decide whether technical/content review decisions remain current.

Whole-document source digests and the shared project revision record lineage and provenance. Record them where they help, but keep them out of the review-input digests, so an unrelated project change does not touch a scene the user approved.

Never write author approval status in `SCENE.md`, `SCENES.md`, or the project review manifest; read it with `review.mjs gates`. Recorded or locked narration retains its existing revision constraints.

## Completion and collaboration

A scene is reviewable when all artifact sections above are current and its evidence exposes the declared visual risks. Missing HTML or playback leaves the artifact incomplete. A visual-only checkpoint may record audio as pending; advancement still requires the shared contract’s delivery and technical review checks.

The scene-stage handoff requires every scene to be reviewable and the [shared scene review gate](hyperframes-review-project.md#scene-review-gate) to pass. Then raise a Review Request for the Picture Review Point and stop. `STORYBOARD.md` is Intermediate and may be planned meanwhile, but render the Video only after the Picture Gate has passed. Outside a Production, apply the collaboration preference recorded at intake instead: for staged reviews, wait for the user's go-ahead at the requested scene or storyboard checkpoints; for agent-executed production with final preview, perform and record the required scene review yourself, then continue through assembly. Review assembled joins, continuity, and whole-film rhythm in the shared project.
