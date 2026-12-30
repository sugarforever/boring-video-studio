# Native narration recorder first slice

Spec: [Standalone recorder design](../docs/plans/2026-12-10-standalone-narration-recorder.md).

- [x] Verify request identity, take selection, and immutable handoff on disk. Add CLI open, status, and bounded wait.
- [x] Wire SwiftUI teleprompter, import, native camera and microphone capture, pause, playback, and handoff.
- [x] Package a local .app and verify Finder launch and CLI handoff against the packaged bundle.

The first slice records an entire script. Capture is always a direct GUI action. Native speech, live text differences, retake detection, and the camera effects pipeline follow this slice.

The packaged application was opened from the CLI, used to play a synthetic video, and used to submit an earlier version from two takes. The CLI retrieved the same selection after the window closed. Physical microphone capture, pause/resume timing, and device interruption remain hardware acceptance checks.
