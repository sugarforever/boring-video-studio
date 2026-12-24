---
name: boring-video
description: Use when developing a content-driven video from a topic, research bundle, article, or draft, or when routing an existing script or non-argument video into HyperFrames production.
---

# Boring video

Orchestrate content development and a progressively refined HyperFrames project as one chain. Content is established before it is adapted for speech or visuals; the scene stage finishes the actual video scenes and jointly reviews narration and visuals, storyboard plans their assembly, and HyperFrames joins them with boundary transitions for final delivery.

## Intake

For a narrated explainer built around existing footage and original audio, continue through `$video-cut` if installed.

Resolve existing decisions from the request and project files. First classify the input:

- **Content-driven:** research, evaluation, analysis, opinion, tutorial, news, profile, or another narrated work whose value depends on a complete argument and may also become a blog article.
- **Direct-production:** a locked script, product promo, UI demonstration, music-led piece, short motion graphic, or another work that does not need an article to establish its meaning.

Resolve reusable **production defaults** from explicit project, series, brand, or team guidance before asking for one-off choices. Create the workflow `BRIEF.md` at intake and record each adopted default, its source, and its scope there so every upstream skill can read it before making content or voice decisions; carry the same brief into the HyperFrames project when that project is created. A current request overrides a reusable default. Defaults may cover recurring structure, language and voice, design truth, cover ratios, publishing targets, or terminal presentation, but must not be inferred from an unavailable personal profile. Read the `## Parameters` block of a project-root `PRODUCTION-TASTE.md` and any taste files the project `AGENTS.md` points to; copy each parameter into `BRIEF.md` with its source and scope. Keep project-specific conventions in project files rather than universalizing them into this skill.

Taking over an existing project or modeling an episode on a past one also goes through intake: that project or past-episode folder is the input. Fill `BRIEF.md` from it, then continue at the first stage that is missing or needs changes.

For a Production whose `production.json` records an Article Starting Point and an `articleImport` choice, follow [Article import](references/article-import.md) before the Chain.

For other content-driven work, locate the first missing content artifact. A supplied article counts only when the user explicitly confirms it as the content master. Store or adapt it as `content/ARTICLE.md` with this provenance:

```yaml
---
source: external
origin: <URL or path>
origin_revision: <Git revision, source digest, or captured-at timestamp>
voice:
  language: ...
  skills: []
  documents: []
  unavailable: []
  status: resolved | assumed
---
```

Do not manufacture an article merely to satisfy the chain for direct-production work; load `/hyperframes` and let its current intent layer own intake and workflow selection.

When this intake creates or adapts `content/ARTICLE.md`, read [`references/markdown-review.md`](references/markdown-review.md) and present that authoritative Markdown before starting `/to-spec-beats`.

For content-driven work, ask one compact question for any missing production choices:

1. **Presentation:** faceless, footage, screen capture, talking head, or mixed media?
2. **Collaboration (outside a Production only):** scene/storyboard reviews or agent-executed production with final preview? In a Boring Video Studio Production the Review Points decide where the work stops.
3. **Voice:** HyperFrames voice, ListenHub TTS, MiniMax TTS (`minimax-tts`), user recording, or no narration? In a Boring Video Studio Production, synthesized narration uses the Production's Voice, recorded in its Brief's Speech section: ask only whether to synthesize, and tell the user the Voice button on the Production page changes it.
4. **Design:** existing design truth, named direction, or agent-proposed direction?
5. **Publishing:** which covers, platform adaptations, blog/article variants, subtitles, or social copy are requested, if any?

Record the answers and adopted production defaults in the workflow `BRIEF.md`. In agent-executed work, propose and record a design direction when the user leaves it open. For direct-production work, pass the resolved defaults and any publishing request into the `BRIEF.md` owned by `/hyperframes` rather than repeating the content-chain questions.

## Review Points

The user reviews at four Review Points: What to Say, How It Sounds, Picture, and Whole Video. Follow [Review Points and Gates](references/review-points.md): write no approval fields, check a Gate with the review helper before the first work past its Review Point, and raise a Review Request and stop when a Review Point's Artifacts are ready. Answer the user's Comments in their Threads ([review files](references/review-files.md)).

## Chain

For `/to-scenes` through `/to-video`, use [the shared project contract](references/hyperframes-review-project.md) for project identity, scene approval, and assembly boundaries. Each stage reads its applicable sections and carries project/review state in its artifacts.

For content-driven work, start at the first missing or explicitly revised artifact:

1. `/develop-topic` → `content/RESEARCH.md`, experiment reports, and `content/TOPIC.md`
2. `/to-article` → `content/ARTICLE.md`
3. `/to-spec-beats` → `BEATS.md`
4. `/to-narration` → `NARRATION.md`; raise a **What to Say** Review Request for the Artifacts still awaiting Approval and stop
5. `/to-scenes`, once What to Say has passed, → separate `scenes/<scene-id>/SCENE.md` artifacts under [the scene review contract](references/scene-review.md), a `SCENES.md` index, and finished scenes with passed joint narration/visual review in the shared HyperFrames project
6. `/to-storyboard` → HyperFrames-native `STORYBOARD.md` assembly plan for the finished scenes
7. `/to-video` → production continuation and Studio review in that project

[The artifact declaration](references/artifacts.md) lists these files with their kind, inputs and Review Point; Boring Video Studio shows a Production's Artifacts from it. Write each at its declared path, and declare any new reviewable file there.

Finish each skill's completion criterion before advancing. A downstream finding returns to the artifact that owns the decision, then propagates forward.

For revisions to an existing video, start from its current project, review record, and user-approved constraints. Route scene content, assets, narration, internal shots, reveals, and local timing changes to `/to-scenes`; scene placement and boundary-transition plans to `/to-storyboard`; and assembly, mastering, export, or integrated viewing checks to `/to-video`; update only the affected scope and its dependent artifacts. Carry explicit user feedback into those decisions so the same finding is checked across comparable scenes, rather than fixed only at the reported timestamp.

When publishing outputs were requested for content-driven work, open a **publication branch** after the article, narration, and scene direction are stable. Derive cover direction from the approved design truth and scene evidence; derive platform copy, blog/article adaptations, subtitles, and social copy from the approved content and narration. For direct-production work, this wrapper owns the same branch beside `/hyperframes`: open it after the locked source and HyperFrames design direction are stable, deriving copy from that source and covers from that design direction. Record requested outputs, source digests, target platforms or ratios, and output paths in `PUBLISHING.md`. To fill platform upload pages, follow [Platform submission](references/platform-submission.md). Video production may continue while this branch is prepared, but neither branch may silently invent new claims or a competing visual identity.

When the user begins with a complete article they confirm as the content master, start at `/to-spec-beats`. When they begin with later content-driven artifacts, recompute every present artifact digest, require each child to carry the current digest of its immediate parent, and read the Gates with the review helper; then resume at the first missing stage, or at the Review Request for a Review Point that has not passed. Artifact existence alone is not resumable state. Direct-production inputs bypass this content chain and begin at `/hyperframes`; never reinterpret a locked script as permission to invent an article, thesis, or claims.

## Handoff

Presentation and workflow are separate decisions. Collect the presentation intent without selecting a workflow from memory. For content-driven work, `/to-scenes` resolves the current `/hyperframes` route when it creates the project; `/to-video` continues that recorded route under the current contract. Direct-production work remains in `/hyperframes`; this wrapper resumes only to produce any requested publication branch.

## Done

Content-driven planning is complete when What to Say has passed and the content artifacts, four planning artifacts, and referenced visual evidence agree and satisfy their owners. A content-driven wrapper run is complete when `/to-video` continues the reviewed HyperFrames project with the confirmed voice branch through the selected production workflow, HyperFrames Studio owns the playable timeline review, and any requested publication branch has source-linked outputs recorded in `PUBLISHING.md`. A direct-production run is complete when its `/hyperframes` workflow owns the playable review and this wrapper has recorded any requested publication outputs in `PUBLISHING.md`.
