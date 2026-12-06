# Segmented recording

Use this branch when recording, revising or processing individual script lines. The default UI records one nonempty script line per segment; switch to whole-script mode for existing continuous takes. Both kinds of take remain in the same session.

## Edit and record

Use the menu's segment manager to edit a segment, insert after it, reorder, archive or restore it. The server owns stable segment IDs; text and position never identify recordings. Each segment retains its versions and one persisted selection. Archiving retains audio, chunks and selection. Restoring reuses its identity. Each take stores its start-time text in `takes/<id>/script.txt`, including when the draft changes during recording. A changed-text warning shows the selected take's snapshot; listen and explicitly choose whether to keep it or record a replacement.

Use previous/next on the reading page to move through segments. Stop and save before changing segment or version; listen and select versions in the menu. Recovery and backup follow [recovery.md](recovery.md) and operate on that segment's take. Saved chunks survive refresh; the final unsent chunk can be lost on interruption.

For changes made outside the UI, `--update-script` archives the former segments and creates new identities. Restore and edit former segments in the manager when their recordings should remain associated. This conservative import avoids guessing identity for duplicate or rewritten lines. Finish or abandon incomplete captures before an external update.

**Recording submitted:** every active segment has a complete selected take; `session.json` is `ready`; `handoff.json` has mode `segments`, the current revision, and the same ordered segment/selected-take pairs. A draft edit, selection change or new take invalidates the handoff. Archived segments are excluded.

## Process and deliver

Use the normal `prepare --session` command. It validates the submitted selection, decodes the independent containers to mono 48 kHz PCM, concatenates in handoff order without added gaps, then normalizes the combined audio once. It keeps the joined audio as `segments.joined.wav`, the source recorded in `processing.json`, and writes `segments.json` with source paths, versions, recorded/current text and assembled time ranges, and `script.recorded.txt` as the ordered reference script. Use this recorded-text reference for recognition correction; current draft text is context only. Retake review still applies within each selected recording. The segmented handoff carries audio only: camera takes contribute their sound, and camera export needs a whole-script take.

**Processing complete:** final audio duration agrees with the assembled ranges; the reference script and provenance identify every selected take in order. Keep these alongside downstream subtitles and review notes. If processing fails, retain the original session and rerun into a new output directory after resolving the reported cause.
