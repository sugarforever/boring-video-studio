# 03: Keep multiple Takes, choose a Selection, and export in Card order

**What to build:** The narrator records multiple Takes per Card. The first
successful Take becomes the default Selection; a new Take never auto-replaces an
existing Selection, and changing the Selection requires an explicit choice. Each
Take keeps the script snapshot it was recorded against; editing a Card's text
after it has Takes preserves those snapshots and warns when the current text
differs; splitting or merging a Card that has Takes is refused with a prompt to
preserve the original Card first. The narrator previews the Assembled Audio
(Selections joined in Card order, no gaps, no DSP) and exports a single WAV that
is identical to the preview. Export is refused, naming the missing Cards, if any
Card has no Selection.

**References:** `.scratch/macos-narration-mvp/spec.md` (User Stories 20–28,
40–41; Implementation Decisions: RecordingSession selection/snapshot rules,
Assembly as a media job, Audio format); `GLOSSARY.md` (Take, Selection,
Assembled Audio); `docs/adr/0001-swift-sole-audio-capture-owner.md` (assembly as
a Swift media job).

**Blocked by:** 02.

**Status:** ready-for-agent

**Verification (runnable):** business-interface tests for selection
default / no-auto-replace / explicit change, snapshot preservation plus
edit/split/merge rules, and export ordering and gating; a Swift assembly-job
test (idempotent, atomic registration, source retained); Playwright
retake → select → preview → export; a check that the exported WAV equals the
previewed Assembled Audio sample-for-sample.

- [x] First successful Take = default Selection; a new Take never auto-replaces an existing Selection; explicit Selection change works.
- [x] Each Take keeps its script snapshot; editing a Card with Takes preserves snapshots and warns on difference. (Reading view also shows each Take's snapshot text — US 23.)
- [x] Split/merge on a Card with Takes is refused with a preserve-original prompt. (Merge checks both the target and the folded-in Card.)
- [x] Assembled Audio = Selections in Card order, no gaps, no DSP; preview and exported WAV are identical (same samples).
- [x] Export is refused with the missing Cards named when any Card lacks a Selection.
- [x] Assembly runs as a Swift media job (idempotent, atomic registration, source audio never overwritten). A re-submit whose output was deleted rebuilds from the retained sources rather than returning a stale path.
- [x] Business-interface, assembly-job and UI tests pass; `pnpm check` clean.

**Verification (2026-11-29, Node v24.7.0):** TDD, vertical red→green per behaviour.
`pnpm check` 0 errors / 0 warnings; full `pnpm test` 175 passed, exit 0 (28 files)
— incl. `narration-selection-export` (business-interface: selection default /
no-auto-replace / explicit change, snapshot preservation + current-vs-snapshot
diff, split/merge refusal on Cards with Takes, export ordering + gating with
missing Cards named, idempotent/atomic/source-retained assembly, and
assembly-helper-unavailable → BLOCKED/409) and the real compiled-Swift
`narration-helper-protocol` assembly job (sample-order concatenation, no gaps/DSP,
idempotent, atomic rename, sources retained, and deleted-output rebuild). UI smoke
(`pnpm test:ui`, transport stubbed): retake → default Selection → explicit
re-select → gated export (missing Cards named) → Assembled Audio preview whose
exported WAV is byte-identical to the preview. Two-axis code review (Standards +
Spec) run vs f0ad9ca1; findings fixed (shared `narrationStatus` mapper, accurate
comments, `job.status` scope creep removed as ticket-04 work, deleted-output
rebuild, US 23 per-Take snapshot in the UI). Still pending and NOT verified
(synthesized-audio tests never substitute): real-microphone capture and
recorded-audio quality on a device.
