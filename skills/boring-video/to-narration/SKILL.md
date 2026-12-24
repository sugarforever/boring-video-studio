---
name: to-narration
description: Use when writing or revising spoken narration from complete, lineage-valid video beats, including scripts that must remain open to later visual direction.
---

# To narration

Turn `BEATS.md` into `NARRATION.md`: the spoken version of the article and video structure. This pass changes language for the ear; it does not establish the author's argument for the first time.

## Process

1. Read `BEATS.md`, its `content/ARTICLE.md` source, the cited evidence needed for accuracy, and the resolved voice sources recorded by the article. Recompute the article's SHA-256 and the beats artifact digest; require them to match the beats `source_digest` and `artifact_digest`. Load every applicable writing-style skill or document that is available, including the current writing profile linked from applicable `AGENTS.md` instructions; apply its narration-specific scope even when the article used different rules. Preserve each beat's job, claim, and handoff.
2. Write narration in natural, easy-to-say language. Use concrete subjects, actions, and changes to make events clear, so listeners can follow and understand the account as it unfolds. Preserve the author's voice while adapting reading prose into speech.
   When describing setup, configuration, or a later restart, distinguish the normal user path from project-specific restrictions and identify the actual change from earlier steps. Verify command aliases or script expansion before naming a different mechanism; carry exact commands and UI paths into scene planning rather than packing them into speech.
3. Let visuals carry visible structure, comparison, and transformation. The narration supplies meaning the image cannot communicate alone.
4. Mark paragraph-to-beat boundaries without adding visual instructions. Put unresolved pronunciation or factual questions in an `Open checks` section.
5. Write `NARRATION.md`:

   ```markdown
   ---
   source: BEATS.md
   source_digest: sha256:<BEATS artifact_digest>
   content_source: content/ARTICLE.md
   content_digest: sha256:<SHA-256 of content/ARTICLE.md>
   artifact_digest: sha256:<digest>
   target_duration: ...
   ---

   ## B01 — Title

   <a id="b01-p01"></a>
   Spoken paragraph.
   ```

   Compute `artifact_digest` as SHA-256 of the complete narration file after removing only the `artifact_digest:` line. Downstream stages must recompute it before use.

6. Give every paragraph a stable `<beat-id>-pNN` anchor. Preserve anchors when rewriting that paragraph; assign a new anchor when inserting one.
7. Read it aloud or estimate at the user's known speaking rate. Revise until every beat fits its budget and the full draft fits the target.

Every material fact, viewpoint, and conclusion must trace through its beat to the article. When speech needs content the article does not establish, revise `content/ARTICLE.md` first, and `content/TOPIC.md` too when the change affects a locked topic decision; update `BEATS.md` to match and refresh the source digests, and only then use the content in narration.

Before presenting `NARRATION.md` or any later revision, follow [`../boring-video/references/markdown-review.md`](../boring-video/references/markdown-review.md). Present the authoritative Markdown for inspection without starting or replacing HyperFrames' later voice-review loop. When `BRIEF.md` or `AGENTS.md` resolves a writing profile, first write `NARRATION-REVIEW.md` ([taste review record](../boring-video/references/taste-review.md)). The Narration completes the **What to Say** Review Point with the Topic and the Article: raise its Review Request and stop until the Gate passes ([Review Points and Gates](../boring-video/references/review-points.md)). Record or synthesize no Voiceover before then.

The draft is complete when it is ready for visual planning, every material sentence traces to both a beat and the article, no later visual has been prematurely prescribed, any required `NARRATION-REVIEW.md` covers every profile rule, and the Markdown review completion criterion is satisfied. During `/to-scenes`, the shared HyperFrames project resolves delivery narration audio and finishes each scene's local timing before the Picture review; later stages reuse those reviewed results for assembly.
