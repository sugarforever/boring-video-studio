import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRecordingSessions } from "../src/lib/server/narration/sessions";

const cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});

async function store() {
  const dir = await mkdtemp(join(tmpdir(), "narration-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
  const service = openRecordingSessions();
  cleanup.push(() => service.close());
  return { dir, service };
}

test("imported pasted text splits into Cards by blank-line paragraphs, verbatim", async () => {
  const { service } = await store();
  const session = service.create({
    title: "Intro",
    script: "First paragraph line one.\nFirst paragraph line two.\n\nSecond paragraph.\n\n\nThird paragraph.",
  });
  expect(session.cards.map((card) => card.text)).toEqual([
    "First paragraph line one.\nFirst paragraph line two.",
    "Second paragraph.",
    "Third paragraph.",
  ]);
});

test("splitting preserves a paragraph's own indentation verbatim", async () => {
  const { service } = await store();
  const session = service.create({
    script: "Plain intro.\n\n    Indented line\n    still indented",
  });
  expect(session.cards.map((card) => card.text)).toEqual([
    "Plain intro.",
    "    Indented line\n    still indented",
  ]);
});

test("reopening a RecordingSession restores every Card and its order", async () => {
  const { dir, service } = await store();
  const created = service.create({
    title: "Episode 1",
    script: "Alpha.\n\nBravo.\n\nCharlie.",
  });
  service.close();

  vi.stubEnv("DATA_DIR", dir);
  const reopened = openRecordingSessions();
  cleanup.push(() => reopened.close());
  const restored = reopened.get(created.id);
  expect(restored).toEqual(created);
});

test("imports a .txt/.md file as a Script, preserved verbatim", async () => {
  const { dir, service } = await store();
  const path = join(dir, "my-script.md");
  await writeFile(path, "# Heading kept verbatim\n\nBody paragraph.");
  const session = await service.createFromFile(path);
  expect(session.title).toBe("my-script");
  expect(session.cards.map((card) => card.text)).toEqual([
    "# Heading kept verbatim",
    "Body paragraph.",
  ]);
});

test("rejects importing a file that is not .txt or .md", async () => {
  const { dir, service } = await store();
  const path = join(dir, "notes.pdf");
  await writeFile(path, "anything");
  await expect(() => service.createFromFile(path)).rejects.toThrow();
});

test("editing a Card's text keeps its stable id and leaves other Cards untouched", async () => {
  const { service } = await store();
  const session = service.create({ script: "One.\n\nTwo." });
  const [first, second] = session.cards;
  const updated = service.editCardText(session.id, first.id, "One, revised.");
  expect(updated.cards).toEqual([
    { id: first.id, text: "One, revised." },
    { id: second.id, text: "Two." },
  ]);
});

test("reordering Cards changes their order while keeping ids and text", async () => {
  const { service } = await store();
  const session = service.create({ script: "A.\n\nB.\n\nC." });
  const [a, b, c] = session.cards;
  const reordered = service.reorderCards(session.id, [c.id, a.id, b.id]);
  expect(reordered.cards).toEqual([
    { id: c.id, text: "C." },
    { id: a.id, text: "A." },
    { id: b.id, text: "B." },
  ]);
});

test("reordering rejects an order that is not a permutation of the Cards", async () => {
  const { service } = await store();
  const session = service.create({ script: "A.\n\nB." });
  const [a] = session.cards;
  expect(() => service.reorderCards(session.id, [a.id])).toThrow();
});

test("splitting a Card keeps the first part's id and inserts the rest right after", async () => {
  const { service } = await store();
  const session = service.create({ script: "Hello. World.\n\nTail." });
  const [first, tail] = session.cards;
  const offset = "Hello.".length;
  const split = service.splitCard(session.id, first.id, offset);
  expect(split.cards.map((card) => card.text)).toEqual(["Hello.", "World.", "Tail."]);
  expect(split.cards[0].id).toBe(first.id);
  expect(split.cards[2].id).toBe(tail.id);
  expect(split.cards[1].id).not.toBe(first.id);
});

test("splitting rejects an offset that would leave an empty part", async () => {
  const { service } = await store();
  const session = service.create({ script: "Solo." });
  const [solo] = session.cards;
  expect(() => service.splitCard(session.id, solo.id, 0)).toThrow();
});

test("merging a Card with the next joins their text into the first Card", async () => {
  const { service } = await store();
  const session = service.create({ script: "Hello.\n\nWorld.\n\nTail." });
  const [first, second, tail] = session.cards;
  const merged = service.mergeCards(session.id, first.id);
  expect(merged.cards).toEqual([
    { id: first.id, text: "Hello. World." },
    { id: tail.id, text: "Tail." },
  ]);
  expect(merged.cards.map((card) => card.id)).not.toContain(second.id);
});

test("merging rejects the last Card, which has nothing after it", async () => {
  const { service } = await store();
  const session = service.create({ script: "Only." });
  const [only] = session.cards;
  expect(() => service.mergeCards(session.id, only.id)).toThrow();
});

test("lists RecordingSessions with their titles and Card counts", async () => {
  const { service } = await store();
  const one = service.create({ title: "First", script: "A.\n\nB." });
  const two = service.create({ title: "Second", script: "C." });
  const listed = service.list();
  expect(listed).toEqual(
    expect.arrayContaining([
      { id: one.id, title: "First", createdAt: one.createdAt, cardCount: 2 },
      { id: two.id, title: "Second", createdAt: two.createdAt, cardCount: 1 },
    ]),
  );
  expect(listed).toHaveLength(2);
});
