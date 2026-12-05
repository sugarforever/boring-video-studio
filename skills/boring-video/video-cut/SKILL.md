---
name: video-cut
description: Select key shots and original audio from existing video footage, then reorganize them into a narrated explainer with graphics.
---

# Video Cut

## Project record

Keep each cut in its own project folder: `BRIEF.md`, the HyperFrames project (`index.html`, `compositions/`, `assets/`), recorded audio and `renders/`. Every fact has one home; follow [the cut-project contract](references/cut-project.md):

- **`cut-project.json`** holds the cut's structured facts: theme, sources, scenes with their narration, extracts, visuals and voiceover, review status and exports.
- **The HyperFrames project** holds timing. `scripts/cut_project.py sync` copies it into the record; never type scene timing by hand.
- **`NARRATION.md` and `CUTLIST.md`** are views of the record that `scripts/cut_project.py render` writes. Read them, show them, record from them. Never edit them: change `cut-project.json` and render again.
- **`BRIEF.md`** holds only what the record cannot: the request, decisions and their reasons, research and source context. It does not repeat the narration, the cut list or the theme's fields.

Create the record at intake with `scripts/cut_project.py init`, update it at the end of every stage below, run `render` after changing it (`sync` renders too), and run `scripts/cut_project.py check` before reporting a stage done. Boring Video Studio's 剪辑仔 mode previews the cut from this record, so a stage is not done while `check` reports errors.

## 1. Set scope

Route to `$boring-video` when a topic or article supplies the argument and footage illustrates it. For revisions, identify the current playable cut and its timeline, then resume at the affected stage.

**Done when** `BRIEF.md` records the audience, viewing goal, must-keep material, delivery specs, and any requested approvals.

## 2. Log sources and selects

Preserve the best available source files and original captions. Log each source URL or path, file duration, resolution, frame rate, and caption provenance. Label fallback captions and distinguish source resolution from player settings and export resolution.

For each select, log the source, in/out time, what it shows or says, and why it earns a place. Check the surrounding speech for context that changes its meaning.

Record each source and its caption provenance under `sources`, and the cut's argument and audience in `theme`.

**Done when** every select can be retrieved from the log and material gaps are recorded.

## 3. Plan the cut

Order beats by what the viewer needs to understand. Use narration for context and compression. Keep original audio where hearing the speaker matters. Attribute claims and preserve their scope.

Write narration by beat and reference the corresponding selects, visuals, and highlights. Give any requested recap time to read.

When understanding a beat depends on a visible detail, identify what the viewer needs to read, locate, compare, or see move. Record the spoken cue, the detail, and the source shot or time range that shows it most clearly.

Write the plan straight into the record: each beat is a `scene` with status `planned`, its `narration`, its selects as `extracts` and its intended `visuals`, including any visible detail and its spoken cue. Run `render`; `NARRATION.md` is the recording script and `CUTLIST.md` the cut list for review. Once the look is chosen, fill the theme's look, palette, typography and continuity with the exact colours and families the composition will use.

**Done when** every required point has a beat and each original-audio segment has an auditionable range. For every beat that depends on a visible detail, the cut plan identifies the detail, its spoken cue, and the source shot or time range. Present the script and cut list if the user requested approval here.

## 4. Build and verify playback

Use the project's editor or renderer. Load `$hyperframes` for HyperFrames production. For synthesized narration, load `$minimax-tts`: in Boring Video Studio it synthesizes through the `synthesize_speech` tool with the Voice the user chose, once the user has accepted the script in `NARRATION.md`.

Cut repetition before speeding up speech. Time visuals to the recorded narration and highlights to the spoken cue.

For a close-up, center the zoom on the detail and enlarge it until legible. Point directly to a location, or keep the relevant points visible together for a spatial comparison. Keep graphics and captions clear of the subject. In the first playable review, check at the intended viewing size that the viewer can read, locate, compare, or follow the selected detail before the shot changes.

Verify captions against the actual audio, then apply [source-to-cut time mapping](SYNC-REPAIRS.md#source-to-cut-time-mapping). Apply the agreed language, placement, and burn-in or sidecar format to each track. For [missing speech, caption mismatch, premature cuts, or timing changes](SYNC-REPAIRS.md), repair the affected segment and recheck downstream playback.

Give every scene its own sub-composition whose `data-composition-id` equals its scene id, then run `sync` so scene timing matches the hosts. Record each scene's recorded narration as its `voiceover` with the duration measured from the file. Add proof stills when a scene's look must be judged as a still. The playable review is the HyperFrames project itself; the app plays it from `cut-project.json`.

Review requests from the app name a scene id and quote the user's notes. Set that scene to `revising` while you work and back to `built` when the change is playable; mark a scene `approved` only when the user approves it, and return any changed approved scene to `built`.

**Done when** a playable cut shows the requested changes and passes checks at dialogue joins, highlights, caption changes, and the ending. Mark review notes in cut time and pause for any requested approval.

## 5. Export

Export the reviewed cut into `renders/`, and its requested covers, captions, and platform copy. Add each export that passes the checks below to `exports` with its measured specification. Check covers at the target ratios and thumbnail sizes. Upload or publish only as authorized.

**Done when** the export matches the agreed dimensions, frame rate, tracks, and duration, decodes end to end, and shows the requested changes at the affected timestamps. Verify repaired speech in the exported audio. Report deliverable paths, actual specs, and material limitations.
