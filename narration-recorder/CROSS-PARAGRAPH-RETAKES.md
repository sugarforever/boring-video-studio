# Cross-paragraph retakes

The prompt has two positions while a historical paragraph is being reread. The
first is the position where recording was interrupted. The second follows the
new rendition. A return to an earlier paragraph moves the reading view to that
paragraph and resets its highlights. The in-progress paragraph and the other
paragraphs keep their existing highlights and inline changes. Completing the
reread restores the interrupted position. If the speaker instead starts another
historical paragraph, the unfinished rendition is abandoned and the original
resume position is kept. The speaker can also resume at a recognizable anchor in
the interrupted paragraph before the historical reread is complete.

## Recognition

- Index paragraph openings by their first normalized token. All paragraphs
  with earlier recognized speech are eligible, including the last paragraph
  after the script ends. A paragraph without a validated prior source span can
  be followed on screen, but its audio is preserved in source order. Keep nearby sentence restarts for the paragraph being read.
- Compare candidates against the current continuation and upcoming paragraph
  openings. Require more matching words for historical jumps than for a local
  restart. When beginnings are shared, wait for a distinguishing word. A tied
  match favors forward progress, or stays unaligned when there is no forward
  match. Identical historical paragraphs cannot be resolved from speech alone.
- A previously read sentence inside a paragraph can be reread on its own. For
  sentences and paragraph openings, the prompt uses RapidFuzz's word-level
  Levenshtein distance to rank candidates despite substitutions, insertions,
  or omissions. It keeps exact matches as a fast path and waits when the
  candidates are close. Approximate evidence can move the prompt. A sentence-only edit requires complete, clean timed
  versions and defers to a whole-paragraph replacement for that paragraph.
- Provisional transcripts can drive prompt feedback. A finalized transcript must
  independently confirm the jump and completion before the edit planner acts.
  The historical paragraph needs a timed opening, an aligned ending, and its
  sentences in order. Wording changes between aligned anchors are allowed.
- An unfinished, skipped, or untimed replacement cannot displace the prior
  version. Unassigned speech stays in the source timeline. Paragraphs recorded
  across an interruption can have multiple source spans. An interrupted
  historical rendition does not count as a complete replacement.

## Editing and export

The source WAV or MOV remains continuous and immutable. Once a historical
reread completes, the background planner records its validated source interval
against the paragraph's existing position. At export, it inserts the selected
rendition there and removes its later occurrence and any superseded validated
renditions. Unrelated material follows source order. The selected rendition is
the latest confirmed complete one, even if a later attempt remains unfinished.
Ordinary local retake cuts are applied before assembling these replacements.

The timeline stores source-relative milliseconds and ordered playback ranges,
which may go backward in source time. Audio and video use the same ordering.
Uncertain boundaries, overlapping ranges claimed by different paragraphs, and an
unverified capture clock cause the planner to leave the affected material in
place. The original remains reviewable throughout.

## Recognition recovery and source verification

An unmatched preview is limited to the newest recognizable fragment. Once speech
has remained unaligned, the prompt can recover from a distinct opening or a sufficiently close ordered match in the next
few sentences. Uncertain speech before
that anchor stays out of inline changes and stays in the source recording.

A repeated suffix within the current sentence is recognized after the expected
continuation confirms it. It becomes a cut only after stable timestamps bound
the original occurrence and the reading reaches the end of the sentence.

When the live capture clock is unverified, the app runs native speech analysis
again on audio decoded from the finished WAV or MOV. Media presentation
timestamps supply the source clock. This background pass can produce a
replacement edit plan and has separate transcript and timeline files. Handoff
points to the files used for the chosen edit. The original recording and live
analysis are retained.

A distinctive partial opening can show a tentative retake without moving the
reader or proposing a cut. A confirmed retake remains visible through the
saving and review states, including recognition results delivered at stop.

If live recognition locates a completed paragraph retake but misses part of the original, the saved-file recognizer can corroborate the same occurrence. Only a source-verified replacement near the live anchor is added, and accepted live edits keep priority.

Before export, source PCM energy supplies acoustic splice points. The editor
checks for quiet intervals close to recognized boundaries, keeps a short
lead-in and tail, and leaves uncertain changes in source order. The selected
timeline includes the ranges actually used for export.

## Acceptance cases

- Interrupt a partially read paragraph to redo the immediately preceding one,
  then continue from the interrupted word.
- Redo the first paragraph after completing several others. The edit plays the
  new first paragraph once, followed by the intervening speech in order.
- Redo a paragraph twice, then start a third attempt and abandon it. The second
  completed rendition remains selected and the unfinished footage is preserved.
- Read a shared or identical opening. A historical jump requires distinguishing
  speech. Normal reading and nearby forward recovery keep working.
- Reread a multiple-sentence paragraph with a word changed inside an otherwise
  aligned sentence. The new wording appears inline and in the replacement.
- Verify identical source range ordering for WAV and MOV output, including
  unchanged original bytes and synchronized audio and video splice points.
