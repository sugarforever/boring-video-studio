# Sync repairs

Diagnose from the current playback and the exact take, track, trim, and rate in its timeline.

| Symptom | Repair and verify |
| --- | --- |
| The script contains a line that playback omits | Listen to the referenced take. If the line is missing, record a new take, replace the reference, and retime against its measured duration. Verify the line in the export. |
| Original audio is correct but captions disagree | Keep confirmed cuts. Check the extracted audio against the source captions, align at word level when needed, and correct the transcript before retranslating. Check captions at both ends of the clip. |
| A visual cuts away too soon | Find the spoken cue and extend the visual or supply missing footage. Reclaim time from repetition. Recheck the cue, close-up, and out point together. |
| A trim or playback rate changes | Remap downstream cuts, captions, and highlights. Verify them in playback. |

## Source-to-cut time mapping

Label source, clip-relative, and cut times. With source in point `S`, cut in point `T`, and constant playback rate `r`, source time `t` maps to cut time `T + (t - S) / r`. If audio has already been retimed, use the resulting duration and cue times. Retain only the words audible on each side of a splice.
