# 02: Record a Card with the Swift helper and play back the Take

**What to build:** With a Card selected, the narrator starts and stops a
recording captured by the compiled Swift helper (the sole audio capture owner),
producing a Take saved to disk and bound to the Card it started on. Start, stop
and Card-flip are independent; flipping Cards mid-recording never reassigns the
Take; structural edits (split/merge/reorder) are refused during recording while
manual flip still works. The narrator plays back a single Take. If microphone
permission is denied or unavailable, reading and flipping still work and
recording shows a clear blocked state. This ticket includes the Swift helper
itself, its capability probe, the Node↔Swift JSON Lines bridge and lifecycle
management, and the dev + packaged resource staging so the helper runs in both.

**References:** `.scratch/macos-narration-mvp/spec.md` (User Stories 13–19,
34–36, 42; Implementation Decisions: Capture ownership, Permissions);
`docs/adr/0001-swift-sole-audio-capture-owner.md`; `GLOSSARY.md` (Take, Card);
`docs/ios-narration-app-handoff.md` dev order steps 2–3.

**Blocked by:** 01.

**Status:** ready-for-agent

**Verification (runnable):** protocol-integration tests against the real compiled
helper (capability probe, capture.start/stop/status, errors, lifecycle);
business-interface tests with a faked JSON Lines transport for cardId binding,
start/stop/flip independence, and no-structural-edit-while-recording; Playwright
record → playback with the transport stubbed; `pnpm desktop:dev` launches with
the helper staged; `pnpm desktop:prepare` stages it for packaging.

- [ ] Start/stop recording via the Swift helper produces a Take saved to disk, bound to the start `cardId`.
- [ ] Start, stop and Card-flip are independent; flip mid-recording does not reassign the Take.
- [ ] Structural edits are refused during an in-progress recording; manual Card-flip still works.
- [ ] Single-Take playback works.
- [ ] Mic denied/unavailable → clear blocked state; reading and flipping still work.
- [ ] Capability probe + JSON Lines bridge + lifecycle run in dev (`desktop:dev`) and are staged for packaging (`desktop:prepare`).
- [ ] Protocol-integration, business-interface and UI tests pass; `pnpm check` clean.
- [ ] (On device, manual — pending, NOT yet verified) Real microphone records an audible Take on a supported Mac.
