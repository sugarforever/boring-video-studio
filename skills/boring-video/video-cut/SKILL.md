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

When understanding a beat depends on a visible detail, identify what the viewer needs to read, locate, compare, or see move. Record the spoken cue, the detail, and the source shot or time range that shows it most clearly.

**Done when** every required point has a beat and each original-audio segment has an auditionable range. For every beat that depends on a visible detail, the cut plan identifies the detail, its spoken cue, and the source shot or time range. Present the script and cut list if the user requested approval here.

## 4. Build and verify playback

Use the project's editor or renderer. Load `$hyperframes` for HyperFrames production. Load `$minimax-tts` for MiniMax narration when available.

Cut repetition before speeding up speech. Time visuals to the recorded narration and highlights to the spoken cue.

For a close-up, center the zoom on the detail and enlarge it until legible. Point directly to a location, or keep the relevant points visible together for a spatial comparison. Keep graphics and captions clear of the subject. In the first playable review, check at the intended viewing size that the viewer can read, locate, compare, or follow the selected detail before the shot changes.

Verify captions against the actual audio, then apply [source-to-cut time mapping](SYNC-REPAIRS.md#source-to-cut-time-mapping). Apply the agreed language, placement, and burn-in or sidecar format to each track. For [missing speech, caption mismatch, premature cuts, or timing changes](SYNC-REPAIRS.md), repair the affected segment and recheck downstream playback.

**Done when** a playable cut shows the requested changes and passes checks at dialogue joins, highlights, caption changes, and the ending. Mark review notes in cut time and pause for any requested approval.

## 5. Export

Export the reviewed cut and its requested covers, captions, and platform copy. Check covers at the target ratios and thumbnail sizes. Upload or publish only as authorized.

**Done when** the export matches the agreed dimensions, frame rate, tracks, and duration, decodes end to end, and shows the requested changes at the affected timestamps. Verify repaired speech in the exported audio. Report deliverable paths, actual specs, and material limitations.
