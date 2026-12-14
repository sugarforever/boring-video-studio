# Recording handoff processing

## Reduce noise before editing

On handoff, tell the user that processing will reduce noise, remove abandoned retakes and deliver a listening version with a report. Keep original takes/chunks and script snapshots unchanged. Use a new output directory for each revision, retaining source-to-output mappings.

First scan the entire original (see below), then inspect background-only and spoken intervals to choose and execute noise reduction before normalization and retake cuts. For steady broadband noise, a starting candidate is:

```bash
ffmpeg -i /absolute/path/original.wav -af "afftdn=nr=10:nf=-40" /absolute/path/new-version/denoised.wav
```

Create the new directory first. Tune the filter to the actual recording; for tonal hum, measure its frequency and use targeted notch filtering. Record the executed command and parameters. Normalization applies gain; the optional expander in [background.md](background.md) attenuates quiet intervals. Neither alone establishes noise removal during speech.

Compare matching source/candidate excerpts at comparable playback levels, covering background, quiet speech, onsets and endings. Record residual noise and voice damage using actual listening or an audio-understanding tool. If processing or listening is unavailable, export available A/B previews and mark the stage incomplete. Retain ambiguous speech and report the capability gap.

**Noise stage complete:** an actual noise-reduction operation has run, its source/output and parameters are recorded, and listening evidence supports the selected candidate. Continue with preparation using that candidate as `--audio`, then follow the skill's retake review and subtitle steps.

## Local fan repair

Use the processing environment with NumPy. Keep a 48 kHz mono PCM16 WAV of the untreated continuous take or assembled segments on exactly the same pre-cut timeline as the normalization input. Scan this WAV before treatment and repeat on the conventional listening version after any cuts.

```bash
python scripts/fan_noise.py scan --audio "$ORIGINAL"
python scripts/fan_noise.py scan --audio "$LISTENING_WAV"
```

Look for sustained rises relative to nearby quiet sections. Each ten-second block reports median RMS in dBFS for its quietest 10% of 50 ms windows and separately for windows above −28 dBFS (a speech proxy). Dense speech, silence and breaths can skew these estimates. Listen across the changes and during speech. Skip repair unless residual fan noise is audible. Choose boundaries in quiet passages or at existing joins in **listening-version seconds**.

Install the optional local engine only when needed. Set the paths and numeric boundaries for this recording. Omit `--edit-report` for uncut audio. For cuts use the original `edit_audio.py` report whose `audio` points to the listening WAV. Repeat `--region START END` in chronological order for disjoint repairs.

```bash
python -m pip install pyrnnoise==0.4.6
python scripts/fan_noise.py repair --original "$ORIGINAL" --audio "$LISTENING_WAV" \
  --edit-report "$EDIT_REPORT" --region "$START" "$END" --output "$NEW_VERSION"
```

The helper runs RNNoise locally on the full untreated take for context, measures its delay and the baseline filter offset, then restores kept samples and join fades. It matches RMS separately for each region on loud baseline frames (recording a whole-track fallback for speech-free regions), mixes in 6% gain-matched original by default (adjust with `--dry-mix`), and crossfades inside both edges for up to 240 ms. Outside the selections PCM is unchanged. For uncertain timing, missing loud frames or clipping risk, check the inputs and treatment before retrying. Never substitute a cached track.

Review `narration.edited.wav` and paired `ab/1-before.wav`, `ab/1-after.wav` (numbered per region). Inspect `fan-report.json` for the scan, original edit mapping, gains, delays and paired measurements using the same baseline windows. Listen to both transitions in the full file, internal cuts, quiet endings, breaths and consonants. Check loudness and true peak. Record the command, findings and remaining doubts in `REVIEW.md`. Renew transcript and audio-review evidence for changed audio. Keep the candidate pending explicit listening approval under the gate below, even when the noise metrics improve.

## Report and obtain acceptance

Write the processing report in `REVIEW.md` and summarize it in chat:

- Original and processed version paths, noise diagnosis, executed treatment and comparison evidence.
- Removed retake intervals, reasons and total removed duration; before/after duration and loudness.
- Speech and join review results, unresolved issues and listening limitations.

Link the original, processed listening file and matching A/B excerpts. Ask the user to listen and confirm that noise reduction and retake editing meet expectations. Record `awaiting_audio_approval` in `REVIEW.md` as a workflow status, then yield. This is a review-note status, not a recorder or CLI state.

**Accepted for production:** the user explicitly accepts the delivered version. In a Boring Video Studio Production, that acceptance is the user's Approve of the Voiceover at the How It Sounds Review Point: raise a Review Request with the review helper and record no acceptance yourself ([Review Points and Gates](../../boring-video/references/review-points.md)). Outside a Production, `REVIEW.md` records that version and confirmation. Until then, downstream scenes, storyboard, video assembly, rendering and publishing remain gated. Recorder submission and earlier instructions to continue authorize processing only. For requested revisions, rebuild from retained sources in a new version, update the report and obtain acceptance of that version. Acceptance does not replace the skill's technical and speech-review completion criteria.
