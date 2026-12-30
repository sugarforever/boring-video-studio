# Recorder development checks

Run from the repository root. Use the processing virtual environment with this skill's requirements installed; FFmpeg/ffprobe must be on PATH.

```bash
python -m unittest discover -s skills/boring-video/record-narration/tests -p 'test_*.py'
node --check skills/boring-video/record-narration/assets/recorder.js
node --check skills/boring-video/record-narration/assets/ui.js
node --check skills/boring-video/record-narration/assets/camera-monitor.js
```

## Chrome integration

Install Playwright outside the repository; the tests use installed Chrome and synthetic media devices. Set `PLAYWRIGHT_MODULE` to its absolute module directory and optionally `NARRATION_PYTHON` to a Python executable. Run:

```bash
RECORDER_ONLY=1 node skills/boring-video/record-narration/tests/browser.cjs
CAMERA_TEST=1 RECORDER_ONLY=1 node skills/boring-video/record-narration/tests/browser.cjs
node skills/boring-video/record-narration/tests/reading.cjs
node skills/boring-video/record-narration/tests/segments.cjs
node skills/boring-video/record-narration/tests/resolution.cjs
```

The first two run in whole-script mode and cover audio-only/camera recording, pause removal, playback, save retry, recovery and handoff. The camera branch also checks permission failure, device disconnection and release, dragging, aspect ratios and streaming WebM export. The reading test also checks video-only preflight without takes/files, camera switching/off, permission failure, viewport geometry, text/camera layering, preview continuity across recording, microphone cleanup, startup/idle disconnect, saved preferences and mobile/landscape toolbar bounds. The segment test covers the default mode: per-segment takes and navigation, a draft edit after recording, and ordered handoff. The resolution test covers the camera maximum by default, smaller choices, persistence, the slow-camera fallback and the size of the recorded file.

`RECORDER_ONLY=1` skips normalization of constant-level fake input; Python tests exercise real FFmpeg normalization separately. Synthetic devices do not validate real hardware, Safari or human lip sync. Recovered partial WebM may emit FFprobe's premature-end warning; dependency deprecation/resource warnings may also appear.

## Manual hardware acceptance

1. Start an audio-only take; verify existing recording/playback/handoff.
2. Enable camera from the bottom toolbar; deny permission, then grant it and retry. Check framing before recording and confirm preview adds no takes.
3. Record speech with visible hand claps at start/end; pause for several seconds, resume, stop. Confirm the microphone stops while camera preview continues; then turn camera off and confirm both indicators turn off. Check playback alignment.
4. Save two takes, reload, choose a take and submit. Verify its video matches its script and sound. Exercise save retry and recover a partially uploaded take.
5. Disconnect the camera during recording; confirm automatic saving stops both devices and leaves a visible warning before another take.
6. Process the AV container, remove a deliberate retry, export camera and a corner overlay. Review lip sync around the cut and ensure the camera does not cover important content.

