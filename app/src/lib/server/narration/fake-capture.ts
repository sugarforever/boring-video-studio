import { readFile, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { NARRATION_AUDIO_FORMAT, type CaptureTransport } from "./capture";
import { concatWav } from "./wav";

// A minimal, valid, silent WAV (mono, 48 kHz, 16-bit PCM) so a stubbed Take is a
// real file the UI can load and play.
function silentWav(sampleCount = 4800): Buffer {
  const dataBytes = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(NARRATION_AUDIO_FORMAT.channels, 22);
  buffer.writeUInt32LE(NARRATION_AUDIO_FORMAT.sampleRate, 24);
  buffer.writeUInt32LE(
    NARRATION_AUDIO_FORMAT.sampleRate * NARRATION_AUDIO_FORMAT.channels * 2,
    28,
  );
  buffer.writeUInt16LE(NARRATION_AUDIO_FORMAT.channels * 2, 32);
  buffer.writeUInt16LE(NARRATION_AUDIO_FORMAT.bitDepth, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataBytes, 40);
  return buffer;
}

/**
 * An in-process CaptureTransport that writes a silent WAV instead of opening the
 * microphone. It exists only for the UI smoke (`NARRATION_CAPTURE_FAKE=1`), so
 * the record → playback flow can be driven with no helper and no device. It is
 * never a substitute for on-device real-microphone acceptance.
 */
export function fakeCaptureTransport(): CaptureTransport {
  let recording: { takeId: string; path: string } | undefined;
  return {
    async capabilities() {
      return {
        available: true,
        microphone: "granted",
        canCapture: true,
        format: NARRATION_AUDIO_FORMAT,
        helperVersion: "fake",
      };
    },
    async requestPermission() {
      // The fake is always "granted"; it never prompts the OS.
      return this.capabilities();
    },
    async start(params) {
      recording = { takeId: params.takeId, path: params.path };
    },
    async stop() {
      if (!recording) throw new Error("No fake recording in progress");
      const { path } = recording;
      recording = undefined;
      await writeFile(path, silentWav());
      return { path, durationMs: 100 };
    },
    async status() {
      return { state: recording ? "recording" : "idle" };
    },
    // Assemble Selections into one WAV in process. Mirrors the real media job's
    // contract so the UI smoke exercises the same preview/export path: idempotent
    // by jobId, written to a temp path then atomically renamed, inputs untouched.
    async assemble({ jobId, inputs, output, format }) {
      if (existsSync(output)) return { jobId, path: output };
      const buffers = await Promise.all(inputs.map((path) => readFile(path)));
      const assembled = concatWav(buffers, format);
      const temp = `${output}.part`;
      await writeFile(temp, assembled);
      await rename(temp, output);
      const bytesPerSample = (format.channels * format.bitDepth) / 8;
      const frames = (assembled.length - 44) / bytesPerSample;
      return {
        jobId,
        path: output,
        durationMs: Math.round((frames / format.sampleRate) * 1000),
      };
    },
    close() {},
  };
}
