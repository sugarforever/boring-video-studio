import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  openRecordingSessions,
  CaptureError,
  NarrationError,
  type CaptureTransport,
} from "../src/lib/server/narration/sessions";

const cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});

// A valid (if silent) WAV payload, so "a Take saved to disk" asserts a real
// file the UI could play — the content is faked at the protocol edge, the
// business logic that registers and serves it is real.
function wav(sampleCount = 24): Buffer {
  const dataBytes = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(48000, 24);
  buffer.writeUInt32LE(48000 * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataBytes, 40);
  return buffer;
}

// A fake Swift transport at the JSON Lines boundary. It records the requests it
// received and, on stop, finalizes the Take file the helper would have written.
function fakeTransport(
  overrides: Partial<CaptureTransport> & { canCapture?: boolean } = {},
) {
  const calls: { method: string; params?: unknown }[] = [];
  let recording = false;
  let pendingPath = "";
  const transport: CaptureTransport = {
    async capabilities() {
      calls.push({ method: "capabilities.get" });
      const canCapture = overrides.canCapture ?? true;
      return {
        available: true,
        microphone: canCapture ? "granted" : "denied",
        canCapture,
        format: { sampleRate: 48000, channels: 1, bitDepth: 16 },
        helperVersion: "fake",
      };
    },
    async requestPermission() {
      calls.push({ method: "permission.request" });
      return this.capabilities();
    },
    async start(params) {
      calls.push({ method: "capture.start", params });
      recording = true;
      pendingPath = params.path;
    },
    async stop(params) {
      calls.push({ method: "capture.stop", params });
      recording = false;
      const { writeFile } = await import("node:fs/promises");
      await writeFile(pendingPath, wav());
      return { path: pendingPath, durationMs: 500 };
    },
    async status() {
      return { state: recording ? "recording" : "idle" };
    },
    async close() {},
    ...overrides,
  };
  return { transport, calls };
}

async function store(transport?: CaptureTransport) {
  const dir = await mkdtemp(join(tmpdir(), "narration-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
  const service = openRecordingSessions({ transport });
  cleanup.push(() => service.close());
  return { dir, service };
}

test("start then stop produces a Take saved to disk, bound to the start Card", async () => {
  const { transport } = fakeTransport();
  const { service } = await store(transport);
  const session = service.create({ script: "One.\n\nTwo." });
  const [one] = session.cards;

  const status = await service.startRecording(session.id, one.id);
  expect(status.state).toBe("recording");
  expect(status.cardId).toBe(one.id);

  const take = await service.stopRecording(session.id);
  expect(take.cardId).toBe(one.id);
  expect(service.recordingStatus().state).toBe("idle");

  const bytes = await readFile(take.path);
  expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
  expect(service.listTakes(session.id, one.id).map((t) => t.id)).toEqual([
    take.id,
  ]);
});

test("a Card-flip during recording never reassigns the Take to another Card", async () => {
  const { service } = await store(fakeTransport().transport);
  const session = service.create({ script: "A.\n\nB." });
  const [a, b] = session.cards;

  await service.startRecording(session.id, a.id);
  // Flipping the reading position is a UI-only action; the service exposes no
  // operation that moves an in-progress Take to another Card. The Take stays
  // bound to the Card recording started on.
  const take = await service.stopRecording(session.id);
  expect(take.cardId).toBe(a.id);
  expect(service.listTakes(session.id, b.id)).toEqual([]);
});

test("starting a second recording while one is in progress is refused", async () => {
  const { service } = await store(fakeTransport().transport);
  const session = service.create({ script: "A.\n\nB." });
  const [a, b] = session.cards;
  await service.startRecording(session.id, a.id);
  await expect(() => service.startRecording(session.id, b.id)).rejects.toThrow();
  // The first recording is untouched and can still be stopped.
  const take = await service.stopRecording(session.id);
  expect(take.cardId).toBe(a.id);
});

test("structural edits are refused during recording; reading still works", async () => {
  const { service } = await store(fakeTransport().transport);
  const session = service.create({ script: "A.\n\nB.\n\nC." });
  const [a, b, c] = session.cards;
  await service.startRecording(session.id, a.id);

  expect(() => service.reorderCards(session.id, [c.id, a.id, b.id])).toThrow();
  expect(() => service.splitCard(session.id, a.id, 1)).toThrow();
  expect(() => service.mergeCards(session.id, a.id)).toThrow();
  // Reading the Cards (what a manual flip renders) is unaffected.
  expect(service.get(session.id)!.cards.map((card) => card.id)).toEqual([
    a.id,
    b.id,
    c.id,
  ]);

  await service.stopRecording(session.id);
  // After stop, structural edits work again.
  expect(
    service.reorderCards(session.id, [c.id, a.id, b.id]).cards.map((x) => x.id),
  ).toEqual([c.id, a.id, b.id]);
});

test("microphone blocked: recording is refused with a blocked state; reading and reorder still work", async () => {
  const { service } = await store(fakeTransport({ canCapture: false }).transport);
  const session = service.create({ script: "A.\n\nB." });
  const [a, b] = session.cards;

  await expect(() => service.startRecording(session.id, a.id)).rejects.toThrow(
    /blocked|microphone|denied/i,
  );
  expect(service.recordingStatus().state).toBe("idle");
  // Blocked capture never disables navigation or structural editing.
  expect(service.reorderCards(session.id, [b.id, a.id]).cards.map((x) => x.id)).toEqual([
    b.id,
    a.id,
  ]);
});

test("a Card keeps every Take recorded on it, newest last", async () => {
  const { service } = await store(fakeTransport().transport);
  const session = service.create({ script: "A." });
  const [a] = session.cards;
  await service.startRecording(session.id, a.id);
  const first = await service.stopRecording(session.id);
  await service.startRecording(session.id, a.id);
  const second = await service.stopRecording(session.id);
  expect(service.listTakes(session.id, a.id).map((t) => t.id)).toEqual([
    first.id,
    second.id,
  ]);
  expect(first.path).not.toBe(second.path); // source audio is never overwritten
});

test("reports the capture capabilities probe", async () => {
  const { service } = await store(fakeTransport().transport);
  const caps = await service.capabilities();
  expect(caps.canCapture).toBe(true);
  expect(caps.format).toEqual({ sampleRate: 48000, channels: 1, bitDepth: 16 });
});

test("requesting microphone access delegates to the helper and reports the refreshed capabilities", async () => {
  // A transport that is undetermined until access is explicitly requested, so
  // the request is observable as the thing that flips canCapture to true.
  let granted = false;
  const requests: string[] = [];
  const transport: CaptureTransport = {
    async capabilities() {
      return {
        available: true,
        microphone: granted ? "granted" : "undetermined",
        canCapture: granted,
        format: { sampleRate: 48000, channels: 1, bitDepth: 16 },
        helperVersion: "fake",
      };
    },
    async requestPermission() {
      requests.push("permission.request");
      granted = true;
      return this.capabilities();
    },
    async start() {},
    async stop() {
      return { path: "" };
    },
    async status() {
      return { state: "idle" };
    },
    close() {},
  };
  const { service } = await store(transport);
  // A capability probe never asks for access.
  expect((await service.capabilities()).canCapture).toBe(false);
  expect(requests).toEqual([]);
  // The explicit request does, and returns the fresh capabilities.
  const after = await service.requestMicrophoneAccess();
  expect(requests).toEqual(["permission.request"]);
  expect(after.canCapture).toBe(true);
  expect((await service.capabilities()).microphone).toBe("granted");
});

test("an unavailable helper at the capability probe surfaces a blocked state, not a raw error", async () => {
  // The helper dies before answering the probe that startRecording runs first.
  const transport: CaptureTransport = {
    async capabilities() {
      throw new CaptureError("unavailable", "helper exited");
    },
    async requestPermission() {
      throw new CaptureError("unavailable", "helper exited");
    },
    async start() {},
    async stop() {
      return { path: "" };
    },
    async status() {
      return { state: "idle" };
    },
    close() {},
  };
  const { service } = await store(transport);
  const session = service.create({ script: "A.\n\nB." });
  const [a, b] = session.cards;
  // A BLOCKED NarrationError (so the route maps it to 409), not a raw
  // CaptureError that would fall through to a 500.
  await expect(service.startRecording(session.id, a.id)).rejects.toMatchObject({
    name: "NarrationError",
    code: "BLOCKED",
  });
  expect(service.recordingStatus().state).toBe("idle");
  // Reading and reorder still work when capture is unavailable.
  expect(
    service.reorderCards(session.id, [b.id, a.id]).cards.map((x) => x.id),
  ).toEqual([b.id, a.id]);
});

test("close() releases the database synchronously for an unawaited caller", async () => {
  const { service } = await store(fakeTransport().transport);
  const session = service.create({ script: "A." });
  // Mirror the ticket-01 caller: close without awaiting, then touch the store.
  // The database must already be closed rather than racing a later reopen.
  void service.close();
  expect(() => service.get(session.id)).toThrow();
});

test("adding the Takes table preserves an existing ticket-01 RecordingSession and its Cards", async () => {
  const dir = await mkdtemp(join(tmpdir(), "narration-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  // A ticket-01-shaped database: only recording_sessions and cards exist, with
  // no Takes table.
  const legacy = new DatabaseSync(join(dir, "narration.sqlite"));
  legacy.exec(
    "CREATE TABLE recording_sessions(id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL)",
  );
  legacy.exec(
    "CREATE TABLE cards(id TEXT PRIMARY KEY, recording_session_id TEXT NOT NULL, position INTEGER NOT NULL, text TEXT NOT NULL)",
  );
  legacy
    .prepare("INSERT INTO recording_sessions VALUES(?,?,?)")
    .run("s1", "Legacy", "2026-01-01T00:00:00.000Z");
  legacy.prepare("INSERT INTO cards VALUES(?,?,?,?)").run("c1", "s1", 0, "Alpha.");
  legacy.prepare("INSERT INTO cards VALUES(?,?,?,?)").run("c2", "s1", 1, "Bravo.");
  legacy.close();

  vi.stubEnv("DATA_DIR", dir);
  const service = openRecordingSessions({ transport: fakeTransport().transport });
  cleanup.push(() => service.close());
  // The migration is non-destructive: every Card survives.
  expect(service.get("s1")!.cards).toEqual([
    { id: "c1", text: "Alpha." },
    { id: "c2", text: "Bravo." },
  ]);
  // The newly added Takes table is usable and empty for the migrated Cards.
  expect(service.listTakes("s1", "c1")).toEqual([]);
});
