# 04: Recover from interruptions and run the packaged app outside the repo

**What to build:** After a crash or restart the RecordingSession recovers its
saved Takes, marks any in-progress recording as interrupted (the last unflushed
buffer may be lost) and does not auto-resume; continuing an incomplete Card
means recording a new Take. If the Swift helper exits or the backend restarts,
task state is reconciled via `job.status`, and a resubmitted, double-submitted or
lost-reply assembly never produces a duplicate or overwrites output.
Recording-stop, media-job-cancel and agent/chat Stop are distinct and never
trigger one another. The packaged `.app` runs when relocated outside the
repository, with no dependency on a dev-machine absolute path.

**References:** `.scratch/macos-narration-mvp/spec.md` (User Stories 29–33, 37;
Implementation Decisions: Storage, Recovery, Assembly as a media job, Stop
semantics; Testing Decisions: not-mock-replaceable list);
`docs/adr/0001-swift-sole-audio-capture-owner.md`;
`docs/ios-narration-app-handoff.md` ("媒体状态与重放" and acceptance criteria).

**Blocked by:** 03.

**Status:** ready-for-agent

**Verification (runnable):** business-interface and protocol recovery tests
(interrupted marking, no auto-resume, idempotent jobs, state reconciliation, Stop
independence); `pnpm desktop:smoke` against the packaged app relocated outside
the checkout, with spaces in the path.

- [ ] On restart: saved Takes recovered; in-progress recording marked interrupted; no auto-resume; continue = a new Take.
- [ ] Reload / reopen within a live backend while a recording is in progress: the reading view rehydrates the in-progress recording state (Record→Stop control and the paused structural edits), distinct from the backend-restart interrupted case above — so the UI never shows idle while the backend still holds an active recording. (Deferred here from ticket 02.)
- [ ] Helper exit / backend restart: task state reconciled via `job.status`; resubmit / double-submit / lost-reply never duplicates or overwrites output.
- [ ] Recording-stop, media-job-cancel and agent Stop are distinct; none triggers another.
- [ ] `pnpm desktop:smoke` passes with the packaged app relocated outside the repo (path containing spaces).
- [ ] Automated recovery / idempotency / Stop tests pass; `pnpm check` clean.
- [ ] (On device, manual — pending, NOT yet verified) Real-microphone capture is clear, and the exported WAV matches what was previewed — raw-vs-export consistency only; there is no audio-effects A/B in this iteration (no DSP).
- [ ] (On device, manual — pending, NOT yet verified) Packaged `.app` launches and records on a supported Mac relocated outside the repo.
