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

## Project record

Keep each cut in its own project folder: `BRIEF.md`, the HyperFrames project (`index.html`, `compositions/`, `assets/`), recorded audio and `renders/`. Every fact has one home; follow [the cut-project contract](references/cut-project.md):

- **`cut-project.json`** holds the cut's structured facts: theme, sources, scenes with their narration, extracts, visuals and voiceover, review status and exports.
- **The HyperFrames project** holds timing. `scripts/cut_project.py sync` copies it into the record; never type scene timing by hand.
- **`NARRATION.md` and `CUTLIST.md`** are views of the record that `scripts/cut_project.py render` writes. Read them, show them, record from them. Never edit them: change `cut-project.json` and render again.
- **`BRIEF.md`** holds only what the record cannot: the request, decisions and their reasons, research and source context. It does not repeat the narration, the cut list or the theme's fields.

Create the record at intake with `scripts/cut_project.py init`, update it at the end of every stage below, run `render` after changing it (`sync` renders too), and run `scripts/cut_project.py check` before reporting a stage done. Boring Video Studio's 剪辑仔 mode previews the cut from this record, so a stage is not done while `check` reports errors.

## 1. Review the sources

Preserve the best available source media and original caption tracks. Record source identity, path or URL, duration, resolution, frame rate, and caption provenance. Distinguish the quality of the acquired file, the player setting, and the export. If the requested caption track is unavailable, state what you obtained and label any fallback.

Find the main claims, examples, and context. For each original-audio candidate, record its source, in and out points, what is said, and why viewers should hear it. Check the surrounding speech for qualifications and complete meaning. Keep exact source cues and editorial notes in production records.

Record each source and its caption provenance under `sources`, and the cut's argument and audience in `theme`.

**Done when** every proposed extract is traceable, the source context supports the edit, and material gaps are documented.

## 2. Plan the cut and narration

Arrange the material in an order that helps the audience understand it. Use narration to explain or compress information and original audio where hearing the speaker adds value. Attribute claims to their source and preserve their scope. Introduce a speaker or a quote with enough context to understand it. Connect segments through their ideas.

Write recordable narration by segment. Mark original audio, source in and out points, intended visuals, and highlights separately. Map every required point to narration or original audio. When a recap, checklist, or sign-off is requested, give it its own beat and allow time to read it.

Write the plan straight into the record: each segment is a `scene` with status `planned`, its `narration`, its `extracts` and its intended `visuals`. Run `render`; `NARRATION.md` is the recording script and `CUTLIST.md` the cut list for review. Once the look is chosen, fill the theme's look, palette, typography and continuity with the exact colours and families the composition will use.

**Done when** the narration can be recorded, each extract can be auditioned from its marks, and every required point has a place. Present the script and cut list here if the user requested review before production.

## 3. Build and review the cut

Choose an editor or renderer that meets the project's delivery needs. If the cut uses HyperFrames, load its production guidance for composition, preview, and export. Load `$minimax-tts` if MiniMax is the selected voice provider and the skill is available.

Place visuals against actual recorded duration. Cut repetition and idle material before increasing speed. Give meaningful pauses, examples, and important visuals time to register. Align highlights with the relevant spoken line. For close-ups, identify the target region and use its center as the zoom anchor; check that it stays readable through the move and hold. Use graphics to clarify what viewers should notice and keep them clear of subjects and captions.

Check captions against the actual cut audio and map them to the edit timeline. Confirm caption language, placement, burn-in or sidecar format, and the rules for narration versus original audio. Review the transition between voices for intelligibility and level.

Give every scene its own sub-composition whose `data-composition-id` equals its scene id, then run `sync` so scene timing matches the hosts. Record each scene's recorded narration as its `voiceover` with the duration measured from the file. Add proof stills when a scene's look must be judged as a still. The playable review is the HyperFrames project itself; the app plays it from `cut-project.json`.

**Done when** a playable review is available and the actual cut has been checked at original-audio joins, visual highlights, caption changes, and the ending. Give review notes in cut time.

## 4. Revise

Apply feedback to the current approved material and timeline. For missing narration, mismatched captions, or altered timing, follow [sync repairs](SYNC-REPAIRS.md). Recheck the affected playback and any downstream points that moved.

Review requests from the app name a scene id and quote the user's notes. Set that scene to `revising` while you work and back to `built` when the change is playable; mark a scene `approved` only when the user approves it, and return any changed approved scene to `built`.

**Done when** each requested change is visible or audible in the new review and dependent timings agree. Stop at the review checkpoint if the user asked to approve the cut before export.

## 5. Export

Export the reviewed cut at the agreed specification into `renders/`. Verify dimensions, frame rate, track presence, duration, and full decode on the exported file, then add it to `exports` with its measured specification. Inspect critical joins, captions, requested revisions, and the ending in that export. If missing narration was repaired, listen to or transcribe the relevant exported audio.

Supply requested covers, captions, titles, and descriptions for the same cut. Check covers at the intended ratios and thumbnail sizes. Upload for review or publish only within the user's authorization for that specific action.

**Done when** every requested deliverable exists, works, and matches the same cut. Report paths, actual specifications, and any limits that affect use.
