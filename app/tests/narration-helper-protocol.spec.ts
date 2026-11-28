import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { swiftCaptureTransport } from "../src/lib/server/narration/swift-capture";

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
});
