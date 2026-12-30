# Reading and editing contract

Agreed on 2026-12-13. This is the target behavior for development and acceptance testing. The [README](README.md) describes the shipped workflow.

The manuscript guides navigation. The speaker decides what belongs in the recording. Keep their actual words, order intentional retakes at the passage they replace, and remove only superseded attempts and unwanted silence. A difference from the manuscript alone never justifies a warning, a rewind, a cut or a change to the recording.

## Acceptance cases

| Decision | Recording scenario | Expected behavior |
| --- | --- | --- |
| Q1 | The script says three features. The speaker introduces four and continues. | Follow the continuation without correction prompts. Keep four. |
| Q2 | The speaker says “very, very important” or repeats a phrase for emphasis. | Preserve it whenever intent is ambiguous. A repeated string alone is insufficient. |
| Q3 | “It’s sunny. I’m going to … I’m going to the park.” | Keep “It’s sunny” and the final complete phrase. Apply the same coverage rule to restarts inside a sentence, at its start or at a paragraph boundary. |
| Q4 | A complete earlier passage exists. Its replacement stops halfway and the speaker returns to the interrupted passage. | Restore the previous complete reading. Do not overwrite it with an incomplete attempt. Preserve the uncertain material in the original. |
| Q5 | The speaker breathes, pauses between sentences or changes pace. | Estimate natural gaps from local speech cadence and boundary type. Preserve ordinary breathing and expressive pauses. |
| Q6 | A caption is wrong or missing. | Resolve captions after the edit, in playback order. Caption changes cannot alter audio, video, cut points or reading progress. |
| Q7 | “Today … today we’ll … today we’ll introduce a product.” | Collapse the chain to the last valid delivery once the entire superseded range is clear. No fixed retry count. |
| Q8 | A speaker restarts midway through a sentence. | Rewind the red fill only over the confirmed range and refill as speech progresses. Preserve unrelated highlights. A revised recognition hypothesis alone cannot erase completed text. |
| Q9 | During paragraph 3, reread paragraph 1, then continue paragraph 3. | Play the new paragraph 1 once, the original paragraph 2 and both parts of paragraph 3 once in order. Resume at the interruption point. |
| Q10 | The speaker skips a sentence or a paragraph. | Reacquire the later passage without prompting for missing content. Do not mark the skipped passage as spoken. |
| Q11 | The speaker goes off script for 30 seconds. | Hold the cursor while searching for a reliable anchor. Keep the entire aside and resume following at the anchor. |
| Q12 | The speaker thinks silently for 15 seconds. | Keep recording without interruption. Shorten excess silence in the edit to a natural gap. Apply the same principle to leading and trailing blanks. |
| Q13 | “Today we … sorry, start again … today we introduce a product.” | Once the restart and its extent are clear, remove the abandoned attempt and its reset remark. Preserve unrelated commentary. |
| Q14 | A user needs to recover an edit. | Keep the immutable original, manuscript, source ranges, decisions and playback map. Offer Original and Edited. Per-cut undo is a future UI option. |

## Responsibilities and delivery order

Each work item owns a separate decision and regression test. Keep recognition updates ordered within a take. Run media work in the background without blocking capture.

1. **Locate speech** (Q1, Q10, Q11). Consume ordered provisional and final observations. Return candidate script ranges and source times. Distinguish skipped passages from spoken ones. Test paraphrases, homophones, gaps and long ad-libs.
2. **Resolve retries** (Q2–Q4, Q7, Q9, Q13). Compare continuation against local and historical candidates. Track the interrupted position and the last usable attempt. Distinguish tentative, confirmed, completed and abandoned retries. A confirmed restart can move the cursor before a replacement is safe to export.
3. **Present progress** (Q8). Project accepted position and retry events into a per-take, revisioned snapshot. Ignore stale updates. Keep the manuscript layout stable and animate forward fill. Display-only inference supplies no timing evidence to the editor.
4. **Plan paragraph edits** (Q3, Q4, Q7, Q9, Q13, Q14). At each paragraph boundary, persist source timing and compute a reversible edit plan in the background. A later retry invalidates only affected decisions. Reject stale work and preserve unaffected ranges. Require complete replacement coverage and safe acoustic boundaries before removing material.
5. **Shape pauses and export** (Q5, Q12, Q14). Apply pause decisions to retained speech. At stop, finish pending decisions and assemble one playback map for audio and camera video. Preserve original media when evidence is insufficient. Verify joins, speech edges and audiovisual sync.
6. **Generate captions** (Q6). Use only retained intervals. Check monotonic timestamps, playback order and coverage independently of transcription spelling. Missing or failed caption generation must leave the edited media usable.

## Regression evidence and remaining work

PromptProgress coordinates ordered speech observations. SpeechLocator searches exact forward openings across the manuscript and limits approximate matches to nearby cues. RetryResolver ranks historical targets and resolves local attempts. ReadingSnapshot controls visible coverage independently of edits. SegmentJournal checkpoints the planner on a serial queue and seals it at finish. PauseTrimming works in playback order. CaptionRecovery can recover missing speech only from timing that survived the edit.

Conservative limits remain. A short ambiguous retry can stay in the output. Reset remarks use a small English and Mandarin vocabulary. The pause estimate uses nearby speech and silence durations, with extra space between paragraphs. It cannot infer all expressive pauses. Recognition may vary between runs. The following checks cover examples of these behaviors.

- Replay 渡口的一天. The first line must retain 21 spoken characters through the second 水杯 and 摆上. Check intermediate updates, not just the final transcript.
- Run the [recorded regression suite](README.md#recorded-regression-suite) with Theater, Harbor and MiniMax. Verify source selection, PCM samples, ordering and caption times. Preserve failing recognition packets for deterministic tests when a fresh transcription varies.
- Run `swift test` for intentional emphasis, chained retries with reset remarks, abandoned replacements, skipped passages, long improvisation and different speaking rates. Include both successful edits and conservative preservation.
- Verify microphone and camera recording, pause, resume, stop, playback and handoff on a Mac. Compare audio and video at joins. A transcript-only replay cannot verify those paths.

## Paragraph drafts and review

Capture stays continuous. A stable speech packet that completes a paragraph queues an acoustic pass while recording continues. A new attempt invalidates that paragraph's draft. The worker stores source-relative decisions in `paragraph-N.json` alongside the take. The manuscript margin shows a return arrow during a retry, an ellipsis during processing, a check for a saved rough cut or a clock when review needs to wait. Recognition may finalize several paragraphs together.

Finalization can reuse settled local splices when both the plan and quiet intervals match. It checks the closed file for clock issues, rechecks detours and word joins, reviews uncertain Mandarin readings, and computes pauses across joins before exporting once. A draft is disposable. Recovery uses the transcript and original recording.

For a matching script, open Edited playback and use the play icon beside a paragraph. From and To mark positions relative to that paragraph. Listen to Selection auditions what will be removed. Preview Join auditions either side. Export Copy renders the full take with that interval removed into a new folder, including its timeline and available captions. The stored take and agent handoff remain unchanged. Review controls are hidden for missing or unverified paragraph boundaries.
