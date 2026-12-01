---
name: video-cut
description: Select key shots and original audio from existing video footage, then reorganize them into a narrated explainer with graphics.
---

# Video Cut

## 1. Set scope

Route to `$boring-video` when a topic or article supplies the argument and footage illustrates it. For revisions, identify the current playable cut and its timeline, then resume at the affected stage.

**Done when** `BRIEF.md` records the audience, viewing goal, must-keep material, delivery specs, and any requested approvals.

## 2. Log sources and selects

Preserve the best available source files and original captions. Log each source URL or path, file duration, resolution, frame rate, and caption provenance. Label fallback captions and distinguish source resolution from player settings and export resolution.

For each select, log the source, in/out time, what it shows or says, and why it earns a place. Check the surrounding speech for context that changes its meaning.

**Done when** every select can be retrieved from the log and material gaps are recorded.

## 3. Plan the cut

Order beats by what the viewer needs to understand. Use narration for context and compression. Keep original audio where hearing the speaker matters. Attribute claims and preserve their scope.

Write narration by beat and reference the corresponding selects, visuals, and highlights. Give any requested recap time to read.

**Done when** every required point has a beat and each original-audio segment has an auditionable range. Present the script and cut list if the user requested approval here.

## 4. Build and verify playback

Use the project's editor or renderer. Load `$hyperframes` for HyperFrames production. Load `$minimax-tts` for MiniMax narration when available.

Cut repetition before speeding up speech. Time visuals to the recorded narration and highlights to the spoken cue. For a close-up, anchor the zoom on the target and check that it stays readable. Keep graphics and captions clear of the subject.

Verify captions against the actual audio, then apply [source-to-cut time mapping](SYNC-REPAIRS.md#source-to-cut-time-mapping). Apply the agreed language, placement, and burn-in or sidecar format to each track. For [missing speech, caption mismatch, premature cuts, or timing changes](SYNC-REPAIRS.md), repair the affected segment and recheck downstream playback.

**Done when** a playable cut shows the requested changes and passes checks at dialogue joins, highlights, caption changes, and the ending. Mark review notes in cut time and pause for any requested approval.

## 5. Export

Export the reviewed cut and its requested covers, captions, and platform copy. Check covers at the target ratios and thumbnail sizes. Upload or publish only as authorized.

**Done when** the export matches the agreed dimensions, frame rate, tracks, and duration, decodes end to end, and shows the requested changes at the affected timestamps. Verify repaired speech in the exported audio. Report deliverable paths, actual specs, and material limitations.
