import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { swiftCaptureTransport } from "../src/lib/server/narration/swift-capture";

// A valid mono/48k/16-bit PCM WAV filled with one constant 16-bit sample, so an
// assembled file's sample order is observable: Card 1's constant precedes Card
// 2's. This is a synthesized-audio assembly check — never a real-microphone
// acceptance (that is on-device and still pending).
function wav(sample: number, sampleCount = 64): Buffer {
  const dataBytes = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(48000, 24);
  buffer.writeUInt32LE(48000 * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < sampleCount; i += 1) buffer.writeInt16LE(sample, 44 + i * 2);
  return buffer;
}

// These run against the REAL compiled Swift helper to validate the JSON Lines
// protocol contract and lifecycle — not audio quality and not real-microphone
// capture (that is on-device, manual, and still pending). The helper is
// compiled from source once; the suite is skipped where the Swift toolchain is
// absent (e.g. a non-macOS CI runner).
const swiftc = (() => {
  try {
    execFileSync("swiftc", ["--version"], { stdio: "ignore" });
    return process.platform === "darwin";
  } catch {
    return false;
  }
})();

let workdir: string;
let helperPath: string;

beforeAll(async () => {
  if (!swiftc) return;
  workdir = await mkdtemp(join(tmpdir(), "narration-helper-"));
  helperPath = join(workdir, "narration-helper");
  const source = resolve("desktop/narration/narration-helper.swift");
  execFileSync("swiftc", ["-O", "-o", helperPath, source], { stdio: "pipe" });
  expect(existsSync(helperPath)).toBe(true);
}, 120000);

afterAll(async () => {
  if (workdir) await rm(workdir, { recursive: true, force: true });
});

describe.skipIf(!swiftc)("Swift helper JSON Lines protocol", () => {
  test("completes the protocol handshake and reports a capability probe", async () => {
    const transport = swiftCaptureTransport({ helperPath });
    try {
      const caps = await transport.capabilities();
      expect(["granted", "denied", "undetermined", "restricted"]).toContain(
        caps.microphone,
      );
      expect(caps.format).toEqual({
        sampleRate: 48000,
        channels: 1,
        bitDepth: 16,
      });
      expect(typeof caps.canCapture).toBe("boolean");
    } finally {
      await transport.close();
    }
  });

  test("reports idle capture status before any recording", async () => {
    const transport = swiftCaptureTransport({ helperPath });
    try {
      expect(await transport.status()).toEqual({ state: "idle" });
    } finally {
      await transport.close();
    }
  });

  test("refuses capture.start when the microphone is not available, and stays idle", async () => {
    const transport = swiftCaptureTransport({ helperPath });
    try {
      const caps = await transport.capabilities();
      // When the mic is authorized, real capture is on-device/manual and is not
      // exercised here (this round never opens a real microphone).
      if (caps.canCapture) return;
      await expect(() =>
        transport.start({
          takeId: "t1",
          cardId: "c1",
          path: join(workdir, "t1.wav"),
          format: { sampleRate: 48000, channels: 1, bitDepth: 16 },
        }),
      ).rejects.toThrow(/microphone|blocked|denied|undetermined|restricted/i);
      expect(await transport.status()).toEqual({ state: "idle" });
      expect(existsSync(join(workdir, "t1.wav"))).toBe(false);
    } finally {
      await transport.close();
    }
  });

  test("stopping with no recording in progress surfaces a protocol error", async () => {
    const transport = swiftCaptureTransport({ helperPath });
    try {
      await expect(() => transport.stop({ takeId: "none" })).rejects.toThrow(
        /no recording/i,
      );
      // The helper stays responsive after refusing a request.
      expect(await transport.status()).toEqual({ state: "idle" });
    } finally {
      await transport.close();
    }
  });

  test("assembles Selections in order into one WAV, idempotently, leaving the sources", async () => {
    const transport = swiftCaptureTransport({ helperPath });
    try {
      const a = join(workdir, "sel-a.wav");
      const b = join(workdir, "sel-b.wav");
      const c = join(workdir, "sel-c.wav");
      await writeFile(a, wav(1000));
      await writeFile(b, wav(-2000));
      await writeFile(c, wav(3000));
      const sources = {
        a: await readFile(a),
        b: await readFile(b),
        c: await readFile(c),
      };
      const output = join(workdir, "assembled.wav");

      const result = await transport.assemble!({
        jobId: "job-1",
        inputs: [a, b, c],
        output,
        format: { sampleRate: 48000, channels: 1, bitDepth: 16 },
      });
      expect(result.path).toBe(output);

      // The real compiled helper concatenated the three Selections' PCM, in the
      // given order, with no gaps and no DSP. Independent source of truth: each
      // source's own data bytes (after its 44-byte header), head to tail.
      const assembledPcm = (await readFile(output)).subarray(44);
      const expected = Buffer.concat([
        sources.a.subarray(44),
        sources.b.subarray(44),
        sources.c.subarray(44),
      ]);
      expect(assembledPcm.equals(expected)).toBe(true);

      // Atomic registration: the finished file is present and no temp remains.
      expect(existsSync(`${output}.part`)).toBe(false);

      // Idempotent: re-submitting the same jobId returns the same output without
      // rewriting it (byte-identical), and never duplicates work.
      const again = await transport.assemble!({
        jobId: "job-1",
        inputs: [a, b, c],
        output,
        format: { sampleRate: 48000, channels: 1, bitDepth: 16 },
      });
      expect(again.path).toBe(output);
      expect((await readFile(output)).subarray(44).equals(expected)).toBe(true);

      // The source Selection files are only ever read, never overwritten.
      expect((await readFile(a)).equals(sources.a)).toBe(true);
      expect((await readFile(b)).equals(sources.b)).toBe(true);
      expect((await readFile(c)).equals(sources.c)).toBe(true);
    } finally {
      await transport.close();
    }
  });

  test("re-submitting a jobId whose output was deleted rebuilds it, not a stale path", async () => {
    // One helper process across both submits, so the jobId stays cached in the
    // helper's memory between them — the case where a naive cache would hand back
    // a path whose file no longer exists.
    const transport = swiftCaptureTransport({ helperPath });
    try {
      const a = join(workdir, "del-a.wav");
      const b = join(workdir, "del-b.wav");
      await writeFile(a, wav(500));
      await writeFile(b, wav(-1500));
      const sources = { a: await readFile(a), b: await readFile(b) };
      const expected = Buffer.concat([
        sources.a.subarray(44),
        sources.b.subarray(44),
      ]);
      const output = join(workdir, "del-assembled.wav");
      const format = { sampleRate: 48000, channels: 1, bitDepth: 16 };

      await transport.assemble!({ jobId: "job-del", inputs: [a, b], output, format });
      expect((await readFile(output)).subarray(44).equals(expected)).toBe(true);

      // The Assembled Audio is removed out from under the still-running helper.
      await rm(output);
      expect(existsSync(output)).toBe(false);

      // Re-submitting the same jobId must rebuild a valid WAV from the retained
      // sources rather than return the cached, now-missing path.
      const again = await transport.assemble!({
        jobId: "job-del",
        inputs: [a, b],
        output,
        format,
      });
      expect(again.path).toBe(output);
      expect(existsSync(output)).toBe(true);
      expect((await readFile(output)).subarray(44).equals(expected)).toBe(true);
      expect(existsSync(`${output}.part`)).toBe(false);
      // Sources remain untouched through the rebuild.
      expect((await readFile(a)).equals(sources.a)).toBe(true);
      expect((await readFile(b)).equals(sources.b)).toBe(true);
    } finally {
      await transport.close();
    }
  });
});
