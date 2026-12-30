# Narration Recorder

A native narration app for Apple silicon Macs running macOS 26. Building from source requires the Xcode 26 Swift toolchain.

```sh
cd narration-recorder
swift test
./scripts/package.sh
./scripts/smoke.sh
open 'dist/Narration Recorder.app'
```

Paste or import a script and choose a save location. With the camera off, the app records microphone audio to WAV. Turn on the camera to preview and record video with sound to MOV. You can pause, resume, and save multiple takes in the same project. Review them and click **Send to Agent** to deliver the selected take.

Open the expanded camera preview to select a camera, adjust smoothing, brightness and warmth, blur the background or choose a photo. Appearance controls start at zero. The same Core Image and Vision renderer powers the preview and **Edited** export, including takes with no cuts. **Original** keeps the unfiltered recording. Effects are fixed when recording starts. The app stores a resized copy of the selected background with the take so export can resume without the original photo. On slower devices preview frames may be skipped to protect the microphone and the raw recording.

During recording, on-device speech recognition turns matched words red as you read and scrolls as you move through the script. If you restart a nearby sentence or the opening of any paragraph you already read, the highlight rewinds once the app can distinguish the target. It returns to the interrupted reading position when the reread finishes. The recording view keeps the original manuscript and shows reading progress and confirmed retakes. After a mismatch or short ad-lib, follow-along resumes when the next part of the script is recognizable. A repeated phrase followed by the expected continuation is treated as a retry. The app saves the full take and its original script. As you finish each paragraph, it saves the finalized transcript and source-time edit decisions in the background. After you stop, it stitches confirmed cuts into an **Edited** version. A completed historical reread goes back in the original paragraph position. See [the cross-paragraph retake design](CROSS-PARAGRAPH-RETAKES.md) for how ambiguous or unfinished attempts are handled. Choose **Original** or **Edited** in playback or in **Projects**. If live timings are unreliable, the app checks the original file in the background using its media clock. It keeps ad-libs and uncertain repeats, and preserves the full take if the original still does not provide reliable cut points. macOS may download a speech model on first use for a language. You can still record and scroll manually while recognition is unavailable.

Open **Projects** to browse earlier recordings by date, switch takes, view the original script or the script used for a take, and play back the media. The app remembers recording folders. Use **Add Folder** to find recordings saved in another location.

## Codex and Claude Code

Click **Connect an Agent** to copy instructions with the full path to the bundled command. An agent on the same Mac can run the command from the video project folder.

```sh
narration-recorder record --script /path/to/narration.md
```

The command accepts TXT, Markdown, SRT, and VTT. It uses the current directory as the project folder unless you specify `--workspace`. It opens the app with the script and waits for you to finish recording and send a take. When the status is `submitted`, the result includes the absolute `mediaPath` and `scriptPath`. The `tracks` field identifies which tracks were recorded. The Send button names the version to be delivered. Playback selects Original or Edited for that take, including after closing playback. Edited is the default when available. For an edited delivery, `mediaPath` points to the edit and `originalMediaPath`, `editTimelinePath`, and, when available, `timedTranscriptPath` point to the source files.

After capture finishes, interrupted edits resume on relaunch or when reopening the request. A failed edit leaves the original available. Use the retry arrow in Takes to run it again.

For edited deliveries, `timedTranscriptPath` retains the source recording clock. When verified speech timing is available, `playbackTranscriptPath` identifies a second JSONL transcript in playback order, with milliseconds relative to `mediaPath`. The timeline’s `playbackMap` pairs each retained source interval with its playback interval. Each paragraph’s `readings` records the cue coverage, interruption point and decision for each historical retake. Older deliveries may omit these fields.

The default wait is 30 minutes. Use `--timeout` to choose another duration in seconds. To resume waiting for the same project, run `record --id <recordingId>` from the same folder. Callers can also use `open --request`, `status`, or `wait` individually. Recordings and script snapshots are saved under `narration/recordings/` in the project.

See the [standalone recorder design](../docs/plans/2026-12-10-standalone-narration-recorder.md) for the architecture and plans for camera effects. The packaging script produces a local development build. Public distribution requires Developer ID signing and notarization.

See the [reading and editing contract](READING-AND-EDITING.md) for target behavior, acceptance cases and remaining work.

## Recorded regression suite

Run `./scripts/regression/run.sh` from the recorder package on macOS 26 with Swift 6.2, Python 3.9+, FFmpeg and the English (US) and Mandarin (China) speech assets. The optional first argument overrides the fixture root at `~/Movies/Narration Recorder Fixtures`. The three directories Theater, Harbor and MiniMax each contain an immutable `original.wav` and `script.txt`. The recordings stay local. The checked-in SHA-256 manifest pins both files per case. To run on another Mac, copy the fixture root from the recording Mac.

The runner uses a fresh temporary workspace and prints its path. It feeds the recorded audio through the app’s speech, alignment, edit and export code and re-transcribes the exported WAV. It checks source landmarks, exported samples, caption order and timestamps, including the English short retry. Inspect `recheck.txt` alongside `captions.jsonl` for recognition changes between macOS releases. This offline run does not measure microphone latency or UI timing.

For the partial Ferry take, pass its take directory as a second argument to the runner. The additional manifest pins the WAV, manuscript and original recognition packets. The runner checks the first line at intermediate packet boundaries, then independently transcribes the audio and checks that progress remains visible. This take stops before the last paragraph.

## Local speech noise reduction

On Apple silicon, open a saved audio take in Playback. **Projects → Open** returns to the project’s selected take. Use the Takes list to choose another version. Select **Original** or **Edited**, then click **Noise Reduction** (waveform with a minus sign). **Entire take** is the default. Start with **Denoise**, then compare the results. Strength blends the processed signal with the original. Reduce it if speech loses detail. Background suppression works without identifying a noise source and may leave competing voices, abrupt sounds or room echo.

Choose **Regions** for selective processing. The chart estimates quiet levels in ten-second blocks from the quietest 10% of 50 ms windows. Click a block to listen, or set From and To in playback seconds. A rise can also be breathing or speech. Choose boundaries in pauses and add regions for disjoint fixes. Denoise uses the current selection when the list is empty, otherwise only listed regions.

The signed app includes RNNoise and needs no Python installation. Packaging downloads the pinned PyRNNoise 0.4.6 wheel once, validates its SHA-256 and embeds its arm64 C library. For offline packaging, place the verified wheel in `.build/rnnoise-0.4.6.whl`. This feature accepts 48 kHz mono WAV audio takes. It does not process camera audio, external mixes or arbitrary imported files.

RNNoise processes the whole raw recording locally. The app compensates its measured delay and checks the full sample mapping against the selected version, including reordered retakes. The recorder applies no baseline filter or join fade. A mismatch stops the repair. Speech gain is matched per region using 10 ms frames above −28 dBFS, with whole-track fallback when needed. The default mix retains 6% original sound. Fades stay within the selection and last at most 240 ms on each edge. Long recordings require memory for multiple full-length PCM tracks.

Compare Before and After for each region, then listen to the transitions in Full preview. Files opens the candidate, paired excerpts and noise-report.json. Each attempt has a separate repair folder. Use Cleaned records the choice in approved.json and makes Cleaned available in Playback. Only the most recently accepted repair is listed for that take. Selecting a repair for a previously sent take prepares a new delivery and leaves the prior manifest intact. Send Cleaned hands the agent the chosen WAV, original media path and repairReportPath. An Edited baseline keeps its playback map and existing transcript timing. The scan does not verify speech quality or replace the production audio review.

## Camera framing and export

Use the microphone menu before recording. Turning on the camera starts video-only preview. Expand the preview to change the camera, resolution or effects. Highest ranks the camera's even-sized formats by pixel count and checks H.264 encoder availability. A missing preferred size falls back locally. The readout measures preview delivery, including dropped frames, before effect rendering. Hover for the requested and negotiated sizes. Verify the saved track separately on your hardware.

Use Framing settings to switch between Near lens and full text. Text on top may cover the preview. Switch it off to drag or click the preview and move it with arrow keys. The eye hides the image while capture continues. Turn Off Camera releases it. Preview mirroring, position, framing and reading controls never change the movie.

Review Original or Edited in Playback, send the chosen version, then use the current receipt's recordingId, handoffId and selectedTakeId. Install FFmpeg with libx264 and ffprobe on PATH for MP4 export. Use a fresh path on a volume supporting hard links.

~~~sh
narration-recorder export-camera --workspace "$PWD" --id "$recordingId" \
  --handoff-id "$handoffId" --take-id "$selectedTakeId" --output author.mp4

narration-recorder export-camera --workspace "$PWD" --id "$recordingId" \
  --handoff-id "$handoffId" --take-id "$selectedTakeId" --output composed.mp4 \
  --background content.mp4 --aspect 1:1 --corner bottom-left --width 360 --inset 32
~~~

The submitted movie supplies both picture and sound by default. Edited includes its existing effects and cuts. Background sound is discarded. Width is an even pixel count. The default is one quarter of background width with a 24 px inset at bottom right. Use source, 1:1, 4:3, 16:9 or 9:16 for centered cropping.

For an independently mastered WAV on exactly the submitted timeline, add both `--audio approved.wav` and `--review review.json`. Have the reviewer record the accepted combination in JSON with string fields handoffId, takeId, mediaSHA256, originalSHA256, audioSHA256 and, for Edited, timelineSHA256. Use lowercase SHA-256 hex of the submitted movie, original movie, approved WAV and edit timeline respectively. For Original the first two hashes match. This record identifies what was approved. Listening and sync review are still required. New recordings also check local file identity and modification time, so export before moving or replacing files. Older recordings lack these extra replacement checks.

The JSON response adds cameraExportPath alongside mediaPath, originalMediaPath, scriptPath and any editTimelinePath, timedTranscriptPath (original clock) and playbackTranscriptPath (edited clock). Check lip sync at the start, every resume, both sides of each cut and the end. Check overlay placement against content and subtitles.
