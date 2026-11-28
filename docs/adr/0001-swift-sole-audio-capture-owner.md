---
status: accepted
---

# Swift is the sole audio capture owner for the macOS narration MVP

For the pure-audio narration MVP built onto the existing Electron + independent
Node 24 + Pi Durable app, a compiled Swift helper owns all audio capture. The
Node backend launches it and bridges with JSON Lines; the UI drives
record/stop/retake directly through a local business interface, never through
the model or the Pi tool loop. We chose this to follow the confirmed handoff
architecture, to keep a single capture owner (no two processes opening the
microphone) with consistent media-time and crash-recovery semantics, and to
keep the path open to later video and Speech features.

## Considered options

- **Swift helper as sole capture owner (chosen).** Native AVFoundation capture,
  owned end to end by one process.
- **Browser capture in the Electron renderer** (`getUserMedia` + `MediaRecorder`).
  Simpler for audio-only and reuses the existing browser recorder, but rejected:
  it would split capture ownership, diverge from the native-capture roadmap, and
  have to be torn out once video/Speech capture moves to Swift.

## Consequences

- The Swift helper, capability probe, protocol handshake, lifecycle management
  and packaging (dev and packaged builds) are prerequisites of the recording
  loop, not later additions.
- The Electron renderer does not open the microphone; recorded audio is written
  to disk by the helper and played back by the UI from there.
