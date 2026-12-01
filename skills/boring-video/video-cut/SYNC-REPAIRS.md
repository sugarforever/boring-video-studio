# Sync repairs

Locate the exact media, track, edit points, and playback rate referenced by the timeline. Diagnose using the picture and sound of the actual preview or export.

| Symptom | Repair and verify |
| --- | --- |
| A line appears in the script but is missing in playback | Listen to the referenced recording. Rerecord the affected passage if necessary, use a distinct take, and update the media reference. Confirm the new take contains the line. Retime visuals, captions, and later cuts using its measured duration. Verify the line again in the exported audio. |
| Original audio is correct but captions disagree | Keep confirmed audio and edit points. Extract the actual clip and compare it with the original captions, using word-level alignment where useful. Verify the spoken wording before retranslating or splitting captions, and record their provenance. Review the first, last, and splice-adjacent captions in the cut. |
| The picture changes before the audience can follow | Locate the spoken cue in the actual recording and determine what is missing: words, reading time, or footage. Restore it, extend the relevant visual, and reclaim time from redundant material. Check the explanation, close-up, and out point together. |
| A clip or playback rate changes | Recompute dependent edit points from the source mapping. Check the new captions, highlights, scene transitions, and sound against the assembled timeline. |

## Source-to-cut time mapping

Label source time, clip-relative time, and cut time separately. For a contiguous clip with source in point `S`, cut in point `T`, and constant playback rate `r`, source position `t` maps to cut time `T + (t - S) / r`. If audio has already been processed at the target rate, use its measured duration and relative cue times. For captions crossing an edit point, check the exact words audible on each side before keeping and timing them.
