# Spec: macOS narration recording MVP (pure audio)

Status: ready-for-agent

Requirements basis: `docs/ios-narration-app-handoff.md`. Vocabulary:
`GLOSSARY.md` (Card, Take, Selection, RecordingSession, Script, Assembled
Audio). Capture architecture governed by
`docs/adr/0001-swift-sole-audio-capture-owner.md`.

## Problem Statement

I have a written script and I want to turn it into clean spoken-audio narration
on my Mac. I want to read it aloud in manageable pieces, re-record any piece
until it sounds right, and get back a single audio file — without a video
editor, without cloud services, and without losing my recordings if the app
crashes. Today the only path is a browser-based teleprompter recorder driven
through a coding agent; it works but it is not a native, self-contained app
experience.

## Solution

A narration recorder built into the existing Boring Video Studio desktop app
(Electron shell, independent Node 24 backend, Pi Durable). I import a Script by
pasting text or choosing a `.txt`/`.md` file. The app splits the Script into
Cards by blank-line paragraphs. I read and record Card by Card, keeping as many
Takes per Card as I want. For each Card I pick the Selection used in the final
audio. I preview the Assembled Audio — the Selections joined in Card order — and
that exact audio is what I export as a single WAV file. Everything runs locally;
a Swift helper owns audio capture; recordings that were saved survive a crash or
restart. Manual control is always available: nothing I do to the reading
position ever stops a recording, overwrites a Take, or deletes audio.

## User Stories

1. As a narrator, I want to paste my script text into the app, so that I can start without creating a file.
2. As a narrator, I want to import a `.txt` or `.md` file as my Script, so that I can reuse a script I already wrote.
3. As a narrator, I want to drag a `.txt`/`.md` file into the app to import it, so that import is quick — provided this reuses the simple file path (otherwise it is deferred).
4. As a narrator, I want the Script split into Cards by blank-line paragraphs on import, so that I get sensible reading chunks automatically.
5. As a narrator, I want the imported text preserved verbatim, so that the app never silently rewrites my words.
6. As a narrator, I want to edit a Card's text, so that I can fix a typo or adjust phrasing before recording.
7. As a narrator, I want to merge two Cards, so that I can read them as one breath.
8. As a narrator, I want to split a Card, so that I can read a long paragraph in smaller pieces.
9. As a narrator, I want to reorder Cards, so that the reading sequence matches my intent.
10. As a narrator, I want to see the current Card prominently while reading, so that I can read without hunting.
11. As a narrator, I want the next Card to peek ahead, so that I can prepare for what's coming without it covering the line I'm reading.
12. As a narrator, I want to move to the previous or next Card with a clear control, so that I set my reading position deliberately.
13. As a narrator, I want to start recording the current Card, so that I capture a Take.
14. As a narrator, I want to stop recording, so that I end the current Take when I'm done.
15. As a narrator, I want start, stop and Card-flip to be independent actions, so that moving the reading position never starts or ends a recording on its own.
16. As a narrator, I want a Take bound to the Card it started on, so that flipping Cards mid-recording does not reassign that Take to another Card.
17. As a narrator, I want to record multiple Takes of the same Card, so that I can try again until one is good.
18. As a narrator, I want each Take kept, so that a new attempt never destroys an earlier one.
19. As a narrator, I want to play back a single Take, so that I can judge it before choosing.
20. As a narrator, I want the first successful Take of a Card to become its Selection by default, so that a Card with one good Take needs no extra step.
21. As a narrator, I want a new Take to NOT automatically replace an existing Selection, so that re-recording never silently changes my chosen audio.
22. As a narrator, I want to explicitly choose which Take is the Selection once a Selection exists, so that I stay in control of the final audio per Card.
23. As a narrator, I want to edit a Card's text after it already has Takes, and have each Take keep the script snapshot it was recorded against, so that I can see what was actually read for each Take.
24. As a narrator, I want to be warned when a Card's current text differs from the selected Take's snapshot, so that I can decide whether to keep it or re-record.
25. As a narrator, I want to preview the Assembled Audio (all Selections in Card order, no added gaps), so that I hear the finished narration before exporting.
26. As a narrator, I want the preview and the export to be the exact same audio, so that there are no surprises after export.
27. As a narrator, I want to export the Assembled Audio as a single WAV file, so that I get a clean deliverable.
28. As a narrator, I want export blocked with a clear prompt if any Card has no Selection, so that I never ship narration with a missing piece.
29. As a narrator, I want my source audio never overwritten by a retake, so that I can always go back to an earlier Take.
30. As a narrator, I want saved audio to survive an app crash or restart, so that I don't lose recorded work.
31. As a narrator, I want an in-progress recording that was interrupted to be marked as interrupted on restart, so that I know it did not complete.
32. As a narrator, I want the app to not auto-resume a recording after a crash, so that it never silently captures without me.
33. As a narrator, I want to continue an incomplete Card by recording a new Take, so that recovery is simple and predictable.
34. As a narrator, I want to still navigate Cards and read the script if the microphone permission is denied or unavailable, so that the app is usable even when capture is blocked.
35. As a narrator, I want a clear blocked state when recording cannot start, so that I understand why and what to do.
36. As a narrator, I want recording to work without any model or Pi agent configured, so that basic narration never depends on AI.
37. As a narrator, I want stopping a recording, stopping an agent task, and any app-level Stop to be distinct, so that one never silently triggers another.
38. As a returning narrator, I want to reopen a RecordingSession and find my Cards, Takes and Selections intact, so that I can continue later.
39. As a narrator, I want my narration data kept separate from the chat/agent history, so that media and conversation don't tangle.
40. As a narrator, I want to edit the text of a Card that already has Takes and still keep those Takes, so that I can fix wording without losing recordings.
41. As a narrator, I want splitting or merging a Card that already has Takes to be blocked with a prompt to preserve the original Card first, so that no Take ends up with unclear ownership.
42. As a narrator, I want structural edits (split/merge/reorder) disabled while I'm recording — though I can still flip Cards — so that a recording's ownership never changes underneath it.

## Implementation Decisions

**Where the feature lives.** All in-scope code lands in the existing `app/`
(SvelteKit UI, independent Node 24 backend, Pi Durable). All existing
uncommitted modifications in the working tree are preserved; this work adds to
them, it does not rewrite them.

**RecordingSession service (primary test seam).** A `RecordingSession` domain
service in the Node backend exposes a single local business interface — the
highest seam — covering:

- Create a RecordingSession from an imported Script (pasted text or `.txt`/`.md`
  file).
- Split a Script into ordered Cards by blank-line paragraphs; preserve text
  verbatim (no model rewriting, ever).
- Edit text and reorder Cards; the service owns stable Card IDs (text and
  position never identify a Card or a Take). A Card that already has Takes may
  have its text edited and be reordered, but splitting and merging it are blocked
  in this iteration — the service refuses and prompts the user to preserve
  (duplicate) the original Card first — to avoid unclear Take ownership. No
  structural edit (split, merge, reorder) is allowed while a recording is in
  progress; manual Card-flip (reading-position change) stays available during
  recording.
- Start recording bound to a `cardId`; stop recording; query status. Start,
  stop and Card-flip are independent operations. A Take started on a `cardId`
  stays bound to that `cardId`; changing the reading position does not reassign
  the in-progress Take.
- List Takes per Card. The first successful Take of a Card becomes its Selection
  by default. Once a Selection exists, recording a new Take does NOT replace it;
  changing the Selection requires an explicit choice.
- Each Take stores the Card's script snapshot at record time. Editing a Card's
  text after it has Takes preserves every Take's snapshot; the service can
  report when a Card's current text differs from the selected Take's snapshot.
- Export: assemble the Selections in Card order into one Assembled Audio with no
  added gaps and no DSP (no normalization, no denoise). Export is gated: every
  Card must have a Selection, otherwise export is refused with the missing Cards
  identified.

**Capture ownership (ADR-0001).** A compiled Swift helper is the sole audio
capture owner. The Node backend launches it and exchanges JSON Lines messages
(capability probe, `capture.start`/`capture.stop`/`capture.status`,
`transcript`-free for this MVP, `job.submit`/`job.status` for assembly,
`artifact.ready`, `service.error`). The Electron renderer never opens the
microphone. The UI drives record/stop/flip directly through the
RecordingSession business interface, never through the Pi tool loop. The Swift
helper, its capability probe, protocol handshake, lifecycle management and
packaging (dev and packaged builds) are prerequisites of the recording loop, per
the handoff dev order.

**Assembly as a media job.** Joining Selections into the Assembled Audio runs as
a Swift media job (keeps a single media owner, with idempotent, atomically
registered output and crash recovery). Output is written to a temp location and
atomically registered on success; source audio is never overwritten.

**Audio format.** WAV, mono, 48 kHz, 16-bit PCM — one system-native, stably
supported format. No MP3/M4A this iteration. No inter-card silence.

**Storage.** A RecordingSession persists in the app's backend data directory,
separate from Pi conversation history (media files are not placed in Pi text
history). It retains the Script, Card order, each Take's source audio and script
snapshot, and the per-Card Selection. Saved audio chunks survive restart; the
last unflushed buffer may be lost on interruption.

**Recovery.** On restart, recover saved Takes; mark an in-progress recording as
interrupted; do not auto-resume. Continuing an incomplete Card means recording a
new Take.

**Permissions.** The Swift helper requests microphone access (macOS TCC). If
denied or unavailable, Card navigation, script display and manual controls still
work; recording shows a clear blocked state.

**Stop semantics.** Recording stop, media-job cancel and agent/chat Stop are
defined and surfaced separately; none implicitly triggers another.

**UI.** A new recording view in the SvelteKit app: import entry (paste / file /
drag), Card list with edit/merge/split/reorder, a reading page with the current
Card and a next-Card peek, prev/next, start/stop/retake, a per-Card Take list
with explicit Selection, single-Take playback, Assembled Audio preview, and
export.

## Testing Decisions

A good test asserts external, user-observable behavior through a seam, not
internal implementation detail. Tests are organized around the three confirmed
seams, highest first; existing seams are reused.

1. **RecordingSession local business interface (highest seam, most coverage).**
   Exercise the public operations with in-memory/temp storage and a fake Swift
   transport at the JSON Lines boundary (capture is faked at the protocol edge,
   business logic is real). Behaviors covered:
   - Card split by blank-line paragraphs; text preserved verbatim.
   - Text-edit and reorder keep stable Card identity and preserve each Take's
     script snapshot; current-vs-snapshot difference is reported. Split/merge on
     a Card that has Takes is refused with a preserve-original prompt; any
     structural edit during an in-progress recording is refused while Card-flip
     still works.
   - Start binds `cardId`; a Card-flip during recording does not reassign the
     Take; start/stop/flip independence.
   - First successful Take becomes default Selection; a new Take never
     auto-replaces an existing Selection; explicit Selection change works.
   - Export assembles in Card order with no gaps; export is refused when any
     Card lacks a Selection, naming the missing Cards.
   - Source audio retained across retakes; recovery marks an interrupted
     recording and does not auto-resume.
2. **Swift helper JSON Lines protocol integration.** Run against the real
   compiled helper to validate the protocol contract and lifecycle, not audio
   quality: capability probe, capture lifecycle (start/stop/status), error
   surfaces (`service.error`), `artifact.ready` registration, idempotent job
   handling, and recovery of task state after a helper exit / backend restart.
3. **UI end-to-end.** Drive the real UI through import → Card edit → record
   (helper stubbed at the transport) → retake → select → preview → export,
   asserting the user-visible flow and that start/stop/flip controls are
   independent.

**Prior art.** The app already runs vitest (runtime/API/recovery/provider
suites, ~129 tests incl. crash recovery, Stop, idempotency, skill discovery) and
a Playwright UI smoke (`scripts/smoke-ui.mjs`, `pnpm test:ui`). Mirror those
patterns for the three seams above.

**Not replaceable by mocks (separate on-device acceptance).** Real microphone
capture, audio-quality judgement, and running the packaged `.app` relocated
outside the repository must be verified manually on a real device and recorded
in `VERIFICATION`-style notes. A passing mock/stub test never counts as
real-capture, audio-quality, or packaging acceptance.

## Out of Scope

Deferred to later iterations (kept as real requirements, not cancelled):

- Camera / video recording and basic video output.
- Speech follow-along sentence highlight and automatic Card advance.
- Touch-free control: gestures, Bluetooth remotes, Bluetooth foot pedals, voice
  commands, timed advance.
- iOS client and share extensions (macOS and iOS both).
- Avatar (static, character, or realistic digital human).
- Cloud models / networked processing; Foundation Models as a Pi provider.
- Link import of any kind (dedicated script links and general web pages).
- Loudness normalization and denoise / background suppression.
- Subtitles / SRT generation (depends on transcription, which is deferred).
- Continuous / whole-script recording mode.
- Waveform-region editing and inter-card silence control.
- Live input-level meter / live monitoring (reading shows state + elapsed time
  only).
- MP3/M4A export; code signing, notarization, and auto-update.

## Further Notes

- The existing `skills/boring-video/record-narration` browser recorder is prior
  art for the domain model: its segments map to Cards, its takes to Takes, its
  persisted selection to Selection, its chunked-recovery and no-gap concatenation
  carry over. This MVP re-implements that experience as a native in-app flow.
- Handoff dev order applies: build and verify the Swift helper + capability
  probe + protocol handshake + packaging first, then close the no-AI recording
  loop, before any later enhancement.
- Acceptance criteria drawn from the handoff that this spec must satisfy: manual
  flip always works; a reading-position change never stops recording, overwrites
  a Take, or deletes audio; retake preserves prior Takes; recovery distinguishes
  saved material from incomplete Cards; export matches preview; basic recording
  works with no model/Pi; Stop semantics are distinct; the packaged app runs
  outside the repo without depending on a dev-machine absolute path.
- This spec is a document only. No business code is written by `/to-spec`.
