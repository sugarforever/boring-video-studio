# Webcam narration

## Preview and framing

For preview-only requests, reuse the known session and script. If a new session has no supplied script, create a short UTF-8 framing placeholder rather than requesting narration content; replace it with the intended draft before recording.

Have the user enable “摄像头” and select a device in the bottom toolbar. After camera permission is granted, a video-only preview appears without recording or microphone capture. Device selection is available while idle. The device lists refresh when devices connect or disconnect, so an iPhone used as a Continuity Camera (and its microphone) appears without reloading; Desk View is a separate entry.

Recording uses the selected camera's highest resolution by default. The resolution menu lists the smaller sizes that camera supports; the toolbar shows the size and frame rate actually delivered. The choice is saved locally, and a camera that cannot reach it records at its own maximum. Higher sizes take proportionally more disk space: about 0.7 GB for 12 minutes at 1080p, stored twice (chunks and the assembled take).

The default “靠近镜头” view keeps roughly three lines near the top-center lens position. Adjust “栏宽” to reduce horizontal eye movement, or turn this view off for the full script. Font and scrolling controls apply to both views.

The preview supports dragging and keyboard arrows when focused. Ratio, layering and visibility controls are in the bottom toolbar. “文字置顶” places the preview under readable, translucent text; turn that option off temporarily to drag a covered preview. The camera icon changes visibility only. Turning off “摄像头” releases the preview stream.

Reading and preview preferences are saved locally and affect neither original footage nor exported composition. Only the live preview is mirrored; the original keeps its camera orientation and dimensions.

**Preview ready:** the intended camera picture is visible, its video track is live with no audio track, and the session has no new takes or chunks. Report any unverified condition or pending permission as pending. For preview-only requests, finish here and wait for the user's recording decision; a recorded take and handoff are unnecessary.

## Recording

When recording is requested, the user clicks “开始录音” to grant microphone access and begin one synchronized AV recorder. Pause, resume, saving and recovery share a timeline. Stopping releases recording tracks while the independent preview continues. For interrupted takes, inspect recovered picture and sound, especially the tail.

**Submitted:** satisfy the main skill's submission gate, then verify that `handoff.json` also contains an existing `video` path for the selected take. Its `audio` and `video` intentionally name the same original AV container. `process_audio.py prepare --session ...` extracts its audio through the normal workflow. Preserve the container and chunks.

## Synchronized export

Complete the main skill's audio and subtitle review first. Match the handoff, processing source and edit-report source to the same take; matching durations alone cannot prove identity. Use the final reviewed WAV as export audio.

When retakes were cut, supply `edit_audio.py`'s `edit-report.json` in the original take's time coordinates. Combine repeated edits into one original-timeline cut plan; a report against an already edited intermediate cannot drive the original camera. Without cuts, omit `--edit-report`; normalization and background suppression preserve timing.

```bash
python3 scripts/export_camera.py \
  --video /absolute/session/takes/TAKE/original.webm \
  --audio /absolute/edited/narration.edited.wav \
  --edit-report /absolute/edited/edit-report.json \
  --output /absolute/delivery/author.mp4
```

For picture-in-picture, add `--background /absolute/content.mp4 --corner bottom-left`. The content video must already follow the reviewed narration timeline and cover its duration. Export uses the reviewed WAV as sound, discards background/original sound and ends with the narration.

Choose framing independently of the preview: `--aspect 1:1` center-crops the camera; the default retains source framing. Consult `--help` for the other ratios, corners, width and inset controls. Use a fresh output path. If the window exceeds the content bounds, reduce its width or inset. Export requires FFmpeg/ffprobe and produces H.264/AAC MP4.

**Delivered:** inspect lip sync at the beginning, after pause/resume, around every cut and near the end; frame/duration checks alone are insufficient. Check that the overlay leaves important content and subtitles visible. Link the original AV container, camera/composed export, final audio/subtitles and any edit report. Keep sync review pending for any unchecked sync point. Report untested hardware/browser combinations separately in the review notes.
