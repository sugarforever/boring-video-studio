---
name: video-cut
description: Select key shots and original audio from existing video footage, then reorganize them into a narrated explainer with graphics.
---

# Video Cut

Own the edit from source footage to a playable review or final export. Shape an explanation around what the footage shows and what its speakers say. Keep the current brief, source evidence, narration, and edit timeline in agreement.

## Intake and routing

Identify the approved cut or first missing deliverable. Use the user's request and project guidance to resolve audience, viewing goal, must-keep material, length, aspect ratio, narration, captions, and review stage. Record decisions and their scope in `BRIEF.md`. A current request overrides project defaults.

- **Source-led explainer:** Start with this skill when existing footage and original audio supply the substance. Work from the first incomplete stage below.
- **Topic- or article-led video:** Route to `$boring-video` when the topic, research, or article supplies the argument and footage illustrates it.
- **Revision:** Locate the current playable cut and its timeline. Decide whether the change belongs to the narration, recorded audio, captions, visuals, or delivery files. Update the affected stage and verify its downstream effects.

**Done when** the input, requested deliverables, and next review checkpoint are clear.

## 1. Review the sources

Preserve the best available source media and original caption tracks. Record source identity, path or URL, duration, resolution, frame rate, and caption provenance. Distinguish the quality of the acquired file, the player setting, and the export. If the requested caption track is unavailable, state what you obtained and label any fallback.

Find the main claims, examples, and context. For each original-audio candidate, record its source, in and out points, what is said, and why viewers should hear it. Check the surrounding speech for qualifications and complete meaning. Keep exact source cues and editorial notes in production records.

**Done when** every proposed extract is traceable, the source context supports the edit, and material gaps are documented.

## 2. Plan the cut and narration

Arrange the material in an order that helps the audience understand it. Use narration to explain or compress information and original audio where hearing the speaker adds value. Attribute claims to their source and preserve their scope. Introduce a speaker or a quote with enough context to understand it. Connect segments through their ideas.

Write recordable narration by segment. Mark original audio, source in and out points, intended visuals, and highlights separately. Map every required point to narration or original audio. When a recap, checklist, or sign-off is requested, give it its own beat and allow time to read it.

**Done when** the narration can be recorded, each extract can be auditioned from its marks, and every required point has a place. Present the script and cut list here if the user requested review before production.

## 3. Build and review the cut

Choose an editor or renderer that meets the project's delivery needs. If the cut uses HyperFrames, load its production guidance for composition, preview, and export. Load `$minimax-tts` if MiniMax is the selected voice provider and the skill is available.

Place visuals against actual recorded duration. Cut repetition and idle material before increasing speed. Give meaningful pauses, examples, and important visuals time to register. Align highlights with the relevant spoken line. For close-ups, identify the target region and use its center as the zoom anchor; check that it stays readable through the move and hold. Use graphics to clarify what viewers should notice and keep them clear of subjects and captions.

Check captions against the actual cut audio, then use the [source-to-cut time mapping](SYNC-REPAIRS.md#source-to-cut-time-mapping) to place them on the edit timeline. Confirm caption language, placement, burn-in or sidecar format, and the rules for narration versus original audio. Review the transition between voices for intelligibility and level.

**Done when** a playable review is available and the actual cut has been checked at original-audio joins, visual highlights, caption changes, and the ending. Give review notes in cut time.

## 4. Revise

Apply feedback to the current approved material and timeline. For missing narration, mismatched captions, or altered timing, follow [sync repairs](SYNC-REPAIRS.md). Recheck the affected playback and any downstream points that moved.

**Done when** each requested change is visible or audible in the new review and dependent timings agree. Stop at the review checkpoint if the user asked to approve the cut before export.

## 5. Export

Export the reviewed cut at the agreed specification. Verify dimensions, frame rate, track presence, duration, and full decode on the exported file. Inspect critical joins, captions, requested revisions, and the ending in that export. If missing narration was repaired, listen to or transcribe the relevant exported audio.

Supply requested covers, captions, titles, and descriptions for the same cut. Check covers at the intended ratios and thumbnail sizes. Upload for review or publish only within the user's authorization for that specific action.

**Done when** every requested deliverable exists, works, and matches the same cut. Report paths, actual specifications, and any limits that affect use.
