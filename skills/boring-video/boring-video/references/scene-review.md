# Review one scene at a time

Each scene is a separate review artifact at `scenes/<scene-id>/SCENE.md`. Keep its stable ID and path through revisions. `SCENES.md` is the film-level index and continuity map; it links to the scene artifacts and records their artifact digests. All scenes use one shared HyperFrames project.

## Scene artifact

Include these sections in each `SCENE.md`:

- **Scene contract:** the fields required by [scene-format.md](../../to-scenes/references/scene-format.md), including beat IDs and narration anchors.
- **Narration:** the full spoken text for this scene, inline and in speaking order, with its stable paragraph anchors. Canonical `NARRATION.md` owns the text; refresh this excerpt after accepted edits. If an anchor spans scenes, identify the exact excerpt and its ownership at the boundary.
- **HTML:** a relative link to the actual scene composition `.html` in the shared project and its scene-scoped Studio playback entry. Keep its referenced assets available. The source must be inspectable and the scene playable independently of the whole film.
- **Evidence:** rendered proof images or media, state IDs, project revision, and pending audio or timing limitations.
- **Review:** author approval status (`pending`, `changes_requested`, `approved`, or `stale`), feedback, and reviewed revision; link the separate technical/content review decision defined by the shared scene review gate.

Record source beats and narration digests, owned narration anchors, HTML path and digest, shared project revision, and `artifact_digest`. Compute the artifact digest from the entire `SCENE.md` excluding only its `artifact_digest:` line. Refresh the scene digests in the index before recomputing the index digest; downstream stages validate both.

## HTML handoff

`/to-scenes` finishes each scene under [the shared delivery and review contract](hyperframes-review-project.md#scene-delivery) at its lasting production path. `/to-storyboard` maps those existing compositions to frames and plans remaining work without changing HTML. Reuse an existing composition through canonical `src` and status fields when the loaded HyperFrames contract permits; otherwise retain its source path in the frame's narrative body and leave the frame `outline`. A split or regrouped frame must identify the source compositions it draws from.

`/to-video` mounts those compositions, implements planned boundary transitions and whole-film mastering, and advances statuses after the required checks. Scene-internal changes return to `/to-scenes`; build new assembly HTML only for planned wrappers or joins. Refresh affected artifacts when their review inputs change.

## Present and revise

Present each scene artifact as its own clickable file or native artifact view. Follow [markdown-review.md](markdown-review.md) for the Markdown surface and use Studio for playback. A combined player aids navigation; each scene artifact remains separately accessible.

Apply narration feedback to canonical `NARRATION.md` first, then refresh excerpts and lineage. Apply visual feedback to the owning composition. Refresh affected evidence and digests, then update the index.

### Approval scope

Keep approval bindings in the shared project review manifest. Bind approval to scene-specific review inputs: the scene contract, exact anchored narration excerpt, HTML bytes, a path-to-content-digest map of every dependency used by that scene (including transitive CSS, JavaScript, fonts, assets, and audio), and the displayed evidence and declared review limitations. Retain a snapshot or digest for each input so changes can be compared. A changed shared dependency affects every scene whose dependency map contains it. Use the same input bindings to determine whether technical/content review decisions remain current; a changed input marks those decisions stale as well.

Whole-document source digests, the scene artifact digest, and shared project revision record lineage and provenance; they are not approval validity keys. Refreshing those metadata after an unrelated edit preserves approval when the scene's review inputs match. Record the reviewed revision for traceability even when the project advances.

Only explicit user approval sets `approved`. A change to a bound review input makes that scene's approval `stale`; presentation and technical checks leave author approval pending. Mirror the manifest's status in the artifact and index, then refresh their digests. Recorded or locked narration retains its existing revision constraints.

## Completion and collaboration

A scene is reviewable when all artifact sections above are current and its evidence exposes the declared visual risks. Missing HTML or playback leaves the artifact incomplete. A visual-only checkpoint may record audio as pending; advancement still requires the shared contract’s delivery and technical review checks.

The scene-stage handoff requires every scene to be reviewable and the [shared scene review gate](hyperframes-review-project.md#scene-review-gate) to pass. Apply the collaboration preference recorded at intake: for staged reviews, obtain current approval at the requested scene or storyboard gates before advancing; for agent-executed production with final preview, perform and record the required scene review yourself, then continue through assembly with author approvals pending. Honor any explicit scene-specific approval gate in either mode. Review assembled joins, continuity, and whole-film rhythm in the shared project.
