import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  openRecordingSessions,
  type CaptureTransport,
} from "../src/lib/server/narration/sessions";
import { concatWav } from "../src/lib/server/narration/wav";

const cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});

// A valid (if distinctive) WAV payload: mono, 48 kHz, 16-bit PCM, filled with a
// per-Take constant 16-bit sample so an assembled file's sample order is
// observable (Card 1's samples precede Card 2's). The content is faked at the
// protocol edge; the business logic that selects, orders and registers it is
// real. This is a synthesized-audio check — never a real-microphone acceptance.
function wav(sample: number, sampleCount = 16): Buffer {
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
  for (let i = 0; i < sampleCount; i += 1)
    buffer.writeInt16LE(sample, 44 + i * 2);
  return buffer;
}

// A fake Swift transport at the JSON Lines boundary. Each stopped Take is written
// with a per-start sample value so assembled sample order is observable. Its
// `assemble` mirrors the real media job's contract (idempotent by jobId, written
// to a temp path then atomically renamed, inputs untouched) so business ordering,
// preview/export identity and idempotency are observable through real WAV files.
function fakeTransport() {
  let recording: { path: string } | undefined;
  let nextSample = 1000;
  const assembleJobs: string[] = [];
  const transport: CaptureTransport & { assembleJobs: string[] } = {
    assembleJobs,
    async assemble({ jobId, inputs, output, format }) {
      assembleJobs.push(jobId);
      if (existsSync(output)) return { jobId, path: output };
      const buffers = await Promise.all(inputs.map((path) => readFile(path)));
      const temp = `${output}.part`;
      await writeFile(temp, concatWav(buffers, format));
      await rename(temp, output);
      return { jobId, path: output };
    },
    async capabilities() {
      return {
        available: true,
        microphone: "granted",
        canCapture: true,
        format: { sampleRate: 48000, channels: 1, bitDepth: 16 },
        helperVersion: "fake",
      };
    },
    async requestPermission() {
      return this.capabilities();
    },
    async start(params) {
      recording = { path: params.path };
    },
    async stop() {
      if (!recording) throw new Error("No fake recording in progress");
      const { path } = recording;
      recording = undefined;
      const { writeFile } = await import("node:fs/promises");
      await writeFile(path, wav((nextSample += 1000)));
      return { path, durationMs: 500 };
    },
    async status() {
      return { state: recording ? "recording" : "idle" };
    },
    async close() {},
  };
  return { transport };
}

async function store() {
  const dir = await mkdtemp(join(tmpdir(), "narration-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
  const transport = fakeTransport().transport;
  const service = openRecordingSessions({ transport });
  cleanup.push(() => service.close());
  return { dir, service, transport };
}

// The interleaved PCM bytes of a WAV written by the fake (canonical 44-byte
// header), read independently of the module's own concat so the assertion has
// its own source of truth for sample order.
async function pcmBytes(path: string): Promise<Buffer> {
  return (await readFile(path)).subarray(44);
}

async function record(
  service: Awaited<ReturnType<typeof store>>["service"],
  sessionId: string,
  cardId: string,
) {
  await service.startRecording(sessionId, cardId);
  return service.stopRecording(sessionId);
}

test("the first successful Take of a Card becomes its Selection by default", async () => {
  const { service } = await store();
  const session = service.create({ script: "Alpha.\n\nBravo." });
  const [alpha] = session.cards;
  const take = await record(service, session.id, alpha.id);
  // A Card with one good Take needs no extra step: that Take is the Selection.
  expect(service.selectedTake(session.id, alpha.id)?.id).toBe(take.id);
});

test("recording a new Take never auto-replaces an existing Selection", async () => {
  const { service } = await store();
  const session = service.create({ script: "Alpha." });
  const [alpha] = session.cards;
  const first = await record(service, session.id, alpha.id);
  const second = await record(service, session.id, alpha.id);
  // The Selection stays the first Take; re-recording never silently changes the
  // chosen audio.
  expect(service.selectedTake(session.id, alpha.id)?.id).toBe(first.id);
  expect(service.listTakes(session.id, alpha.id).map((t) => t.id)).toEqual([
    first.id,
    second.id,
  ]);
});

test("changing the Selection requires an explicit choice and then takes effect", async () => {
  const { service } = await store();
  const session = service.create({ script: "Alpha." });
  const [alpha] = session.cards;
  const first = await record(service, session.id, alpha.id);
  const second = await record(service, session.id, alpha.id);
  // The narrator explicitly picks the second Take; the Selection follows.
  const chosen = service.selectTake(session.id, alpha.id, second.id);
  expect(chosen.id).toBe(second.id);
  expect(service.selectedTake(session.id, alpha.id)?.id).toBe(second.id);
  // And back to the first — the choice stays under the narrator's control.
  service.selectTake(session.id, alpha.id, first.id);
  expect(service.selectedTake(session.id, alpha.id)?.id).toBe(first.id);
});

test("selecting a Take that is not on the Card is refused", async () => {
  const { service } = await store();
  const session = service.create({ script: "Alpha.\n\nBravo." });
  const [alpha, bravo] = session.cards;
  await record(service, session.id, alpha.id);
  const onBravo = await record(service, session.id, bravo.id);
  // A Take belongs to the Card it was recorded on; it can never be another
  // Card's Selection.
  expect(() => service.selectTake(session.id, alpha.id, onBravo.id)).toThrow(
    /take/i,
  );
});

test("editing a Card with Takes preserves each Take's snapshot and reports the difference", async () => {
  const { service } = await store();
  const session = service.create({ script: "Read this aloud." });
  const [card] = session.cards;
  const take = await record(service, session.id, card.id);
  expect(take.scriptSnapshot).toBe("Read this aloud.");

  // Editing the Card's text after it has Takes must not rewrite the snapshot the
  // Take was recorded against.
  service.editCardText(session.id, card.id, "Read this aloud, revised.");
  expect(service.listTakes(session.id, card.id)[0].scriptSnapshot).toBe(
    "Read this aloud.",
  );

  // The service reports that the current Card text now differs from the selected
  // Take's snapshot, so the narrator can decide to keep it or re-record.
  const states = service.cardStates(session.id);
  expect(states).toEqual([
    { cardId: card.id, selectedTakeId: take.id, snapshotDiffers: true },
  ]);
});

test("a Card whose text matches its Selection snapshot reports no difference", async () => {
  const { service } = await store();
  const session = service.create({ script: "Unchanged." });
  const [card] = session.cards;
  const take = await record(service, session.id, card.id);
  expect(service.cardStates(session.id)).toEqual([
    { cardId: card.id, selectedTakeId: take.id, snapshotDiffers: false },
  ]);
});

test("a Card with no Take reports no Selection and no difference", async () => {
  const { service } = await store();
  const session = service.create({ script: "No takes here." });
  const [card] = session.cards;
  expect(service.cardStates(session.id)).toEqual([
    { cardId: card.id, selectedTakeId: undefined, snapshotDiffers: false },
  ]);
});

test("splitting a Card that has Takes is refused with a prompt to preserve it first", async () => {
  const { service } = await store();
  const session = service.create({ script: "Hello there friend." });
  const [card] = session.cards;
  await record(service, session.id, card.id);
  // A split on a Card with Takes would leave Take ownership unclear, so it is
  // refused and the narrator is told to preserve (duplicate) the Card first. The
  // refusal carries its own HAS_TAKES code so the UI shows the preserve prompt
  // (a safe fixed message) rather than a generic invalid-request text.
  expect(() => service.splitCard(session.id, card.id, "Hello".length)).toThrow(
    /preserve/i,
  );
  expect(() => service.splitCard(session.id, card.id, "Hello".length)).toThrow(
    expect.objectContaining({ name: "NarrationError", code: "HAS_TAKES" }),
  );
  // The Card is untouched and its Take is intact.
  expect(service.get(session.id)!.cards).toHaveLength(1);
  expect(service.listTakes(session.id, card.id)).toHaveLength(1);
});

test("merging is refused when either Card involved has Takes, prompting to preserve first", async () => {
  const { service } = await store();
  const session = service.create({ script: "First.\n\nSecond.\n\nThird." });
  const [first, second, third] = session.cards;
  // A Take on the first Card blocks merging it with the next.
  await record(service, session.id, first.id);
  expect(() => service.mergeCards(session.id, first.id)).toThrow(/preserve/i);
  // A Take on the *next* Card also blocks the merge (its audio would be
  // orphaned).
  await record(service, session.id, third.id);
  expect(() => service.mergeCards(session.id, second.id)).toThrow(/preserve/i);
  expect(service.get(session.id)!.cards).toHaveLength(3);
});

test("a Card with no Takes can still be split and merged", async () => {
  const { service } = await store();
  const session = service.create({ script: "Hello there.\n\nTail." });
  const [first] = session.cards;
  const split = service.splitCard(session.id, first.id, "Hello".length);
  expect(split.cards.map((c) => c.text)).toEqual(["Hello", "there.", "Tail."]);
  const merged = service.mergeCards(session.id, split.cards[0].id);
  expect(merged.cards[0].text).toBe("Hello there.");
});

test("export is refused, naming the Cards without a Selection", async () => {
  const { service } = await store();
  const session = service.create({ script: "Alpha.\n\nBravo.\n\nGamma." });
  const [alpha, , gamma] = session.cards;
  // Only the first and last Cards have a Selection; the middle one is missing.
  await record(service, session.id, alpha.id);
  await record(service, session.id, gamma.id);
  await expect(service.assembleAudio(session.id)).rejects.toMatchObject({
    name: "NarrationError",
    code: "INVALID",
  });
  // The refusal identifies the missing Card by its reading position so the
  // narrator knows exactly which one to record.
  await expect(service.assembleAudio(session.id)).rejects.toThrow(/Card 2/);
});

test("the Assembled Audio joins the Selections in Card order with no gaps or DSP", async () => {
  const { service } = await store();
  const session = service.create({ script: "First.\n\nSecond.\n\nThird." });
  const [first, second, third] = session.cards;
  const t1 = await record(service, session.id, first.id);
  const t2 = await record(service, session.id, second.id);
  const t3 = await record(service, session.id, third.id);

  const assembled = await service.assembleAudio(session.id);
  const assembledPcm = await pcmBytes(assembled.path);

  // Source of truth: the three Selections' own PCM, concatenated head to tail in
  // Card order. "No gaps" = nothing between them; "no DSP" = every source byte
  // survives unchanged.
  const expected = Buffer.concat([
    await pcmBytes(t1.path),
    await pcmBytes(t2.path),
    await pcmBytes(t3.path),
  ]);
  expect(assembledPcm.equals(expected)).toBe(true);
  // The Assembled Audio is longer than any single Selection — it is the sum, not
  // one of them.
  expect(assembledPcm.length).toBe(
    (await pcmBytes(t1.path)).length * 3,
  );
});

test("the previewed Assembled Audio and the exported WAV are the identical bytes", async () => {
  const { service } = await store();
  const session = service.create({ script: "Alpha.\n\nBravo." });
  const [alpha, bravo] = session.cards;
  await record(service, session.id, alpha.id);
  await record(service, session.id, bravo.id);

  // Preview and export are the same operation on the same Selection set, so the
  // narrator hears exactly what they export.
  const preview = await service.assembleAudio(session.id);
  const exported = await service.assembleAudio(session.id);
  expect(exported.path).toBe(preview.path);
  const previewBytes = await readFile(preview.path);
  const exportedBytes = await readFile(exported.path);
  expect(exportedBytes.equals(previewBytes)).toBe(true);
});

test("re-assembling the same Selections is idempotent and never overwrites the sources", async () => {
  const { service, transport } = await store();
  const jobs = (transport as CaptureTransport & { assembleJobs: string[] })
    .assembleJobs;
  const session = service.create({ script: "Alpha.\n\nBravo." });
  const [alpha, bravo] = session.cards;
  const a = await record(service, session.id, alpha.id);
  const b = await record(service, session.id, bravo.id);
  const sourceA = await readFile(a.path);
  const sourceB = await readFile(b.path);

  const first = await service.assembleAudio(session.id);
  const second = await service.assembleAudio(session.id);
  // Idempotent: the same Selection set resolves to one registered job, not a new
  // output each time.
  expect(second.path).toBe(first.path);
  expect(jobs).toHaveLength(1);
  // Atomic registration: the finished file exists and no partial temp is left.
  expect(existsSync(first.path)).toBe(true);
  expect(existsSync(`${first.path}.part`)).toBe(false);
  // The source Selection audio is untouched — assembly reads, never writes, it.
  expect((await readFile(a.path)).equals(sourceA)).toBe(true);
  expect((await readFile(b.path)).equals(sourceB)).toBe(true);
  // The Assembled Audio is written somewhere other than the source Takes.
  expect(first.path).not.toBe(a.path);
  expect(first.path).not.toBe(b.path);
});

test("export is blocked (409-mapped) when no assembly helper is available", async () => {
  // A capture-only transport with no `assemble` — the media-job owner is
  // unavailable. Export is refused as BLOCKED, which the narration routes map to
  // a 409, distinct from a 400 gating refusal.
  const dir = await mkdtemp(join(tmpdir(), "narration-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
  const captureOnly: CaptureTransport = {
    async capabilities() {
      return {
        available: true,
        microphone: "granted",
        canCapture: true,
        format: { sampleRate: 48000, channels: 1, bitDepth: 16 },
      };
    },
    async requestPermission() {
      return this.capabilities();
    },
    async start() {},
    async stop() {
      return { path: "" };
    },
    async status() {
      return { state: "idle" };
    },
    async close() {},
  };
  const service = openRecordingSessions({ transport: captureOnly });
  cleanup.push(() => service.close());
  const session = service.create({ script: "Alpha." });
  const [alpha] = session.cards;
  // Record a Take so the Card has a Selection and gating passes — the refusal is
  // then specifically the missing assembly helper, not a missing Selection.
  await service.startRecording(session.id, alpha.id);
  await service.stopRecording(session.id);
  expect(service.selectedTake(session.id, alpha.id)).toBeDefined();
  // Assembly is refused as BLOCKED (→ 409), distinct from a 400 gating refusal.
  await expect(service.assembleAudio(session.id)).rejects.toMatchObject({
    name: "NarrationError",
    code: "BLOCKED",
  });
});

test("changing a Selection produces a new Assembled Audio, not the old one", async () => {
  const { service } = await store();
  const session = service.create({ script: "Alpha.\n\nBravo." });
  const [alpha, bravo] = session.cards;
  await record(service, session.id, alpha.id);
  const bravoFirst = await record(service, session.id, bravo.id);
  const bravoSecond = await record(service, session.id, bravo.id);

  const before = await service.assembleAudio(session.id);
  const beforeBytes = await readFile(before.path);
  // Choosing a different Take for Bravo changes the Selection set, so the
  // Assembled Audio is a different file with different audio.
  expect(service.selectedTake(session.id, bravo.id)?.id).toBe(bravoFirst.id);
  service.selectTake(session.id, bravo.id, bravoSecond.id);
  const after = await service.assembleAudio(session.id);
  expect(after.path).not.toBe(before.path);
  expect((await readFile(after.path)).equals(beforeBytes)).toBe(false);
});
