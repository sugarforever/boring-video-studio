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

- [ ] First successful Take = default Selection; a new Take never auto-replaces an existing Selection; explicit Selection change works.
- [ ] Each Take keeps its script snapshot; editing a Card with Takes preserves snapshots and warns on difference.
- [ ] Split/merge on a Card with Takes is refused with a preserve-original prompt.
- [ ] Assembled Audio = Selections in Card order, no gaps, no DSP; preview and exported WAV are identical (same samples).
- [ ] Export is refused with the missing Cards named when any Card lacks a Selection.
- [ ] Assembly runs as a Swift media job (idempotent, atomic registration, source audio never overwritten).
- [ ] Business-interface, assembly-job and UI tests pass; `pnpm check` clean.
