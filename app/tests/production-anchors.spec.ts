import { expect, test } from "vitest";
import { call, productionSetup, write } from "./fixtures/production";
import { POST as createRoute } from "../src/routes/api/productions/+server";
import { GET as threadsRoute, POST as commentRoute } from "../src/routes/api/productions/[id]/threads/+server";

// Anchors follow their words through the agent's Revisions; Threads whose words
// are gone are Outdated and keep the words they were written against.

const TOPIC = "# Skills beat prompts\n\nA skill is a **reusable** procedure. A prompt is not reusable.\n";

async function topicProduction(text = TOPIC) {
  const setup = await productionSetup();
  const production = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "Skills" })).body;
  const revise = (next: string) => write(production.folder, "content/TOPIC.md", next);
  await revise(text);
  const threads = async () =>
    (await call(threadsRoute, "GET", `/api/productions/${production.id}/threads?artifact=topic`, undefined, { id: production.id })).body;
  const comment = async (anchor: { quote: string; prefix: string; suffix: string }) =>
    (await call(commentRoute, "POST", `/api/productions/${production.id}/threads`, { artifactId: "topic", anchor, body: "Note." }, { id: production.id })).body;
  return { ...setup, production, revise, threads, comment };
}

/** The words at a Thread's current place, read from the Artifact as it now is. */
const wordsAt = (text: string, thread: any) => text.slice(thread.at.start, thread.at.end);

test("a Thread reports where its words are in the current Artifact", async () => {
  const { threads, comment } = await topicProduction();
  await comment({ quote: "**reusable** procedure", prefix: "A skill is a ", suffix: ". A prompt" });
  const [thread] = await threads();
  expect(thread.outdated).toBe(false);
  expect(wordsAt(TOPIC, thread)).toBe("**reusable** procedure");
  expect(thread.at.start).toBe(TOPIC.indexOf("**reusable**"));
});

test("a Thread follows its words when the agent changes the text before them", async () => {
  const { threads, comment, revise } = await topicProduction();
  await comment({ quote: "**reusable** procedure", prefix: "A skill is a ", suffix: ". A prompt" });
  const revised = "# Why skills beat long prompts\n\nAn intro paragraph.\n\nA skill is a **reusable** procedure. A prompt is not reusable.\n";
  await revise(revised);
  const [thread] = await threads();
  expect(thread.outdated).toBe(false);
  expect(thread.at.start).toBe(revised.indexOf("**reusable** procedure"));
  expect(wordsAt(revised, thread)).toBe("**reusable** procedure");
});

test("a repeated phrase stays on the occurrence its context points to", async () => {
  const { threads, comment, revise } = await topicProduction();
  // The second "reusable", at the end of the paragraph.
  await comment({ quote: "reusable", prefix: "A prompt is not ", suffix: ".\n" });
  const [before] = await threads();
  expect(before.at.start).toBe(TOPIC.lastIndexOf("reusable"));

  const revised = "Intro.\n\nA skill is a **reusable** procedure. Skills are reusable too. A prompt is not reusable.\n";
  await revise(revised);
  const [after] = await threads();
  expect(after.outdated).toBe(false);
  expect(after.at.start).toBe(revised.lastIndexOf("reusable"));
});

test("a Thread whose words were rewritten is Outdated and keeps its original quote", async () => {
  const { threads, comment, revise } = await topicProduction();
  await comment({ quote: "**reusable** procedure", prefix: "A skill is a ", suffix: ". A prompt" });
  await revise("# Skills beat prompts\n\nA skill is a repeatable routine. A prompt is not reusable.\n");
  const [thread] = await threads();
  expect(thread.outdated).toBe(true);
  expect(thread.at).toBeUndefined();
  expect(thread.anchor.quote).toBe("**reusable** procedure");
});

test("a Thread whose occurrence was removed does not jump to another place with the same words", async () => {
  const { threads, comment, revise } = await topicProduction();
  await comment({ quote: "reusable", prefix: "A prompt is not ", suffix: ".\n" });
  await revise("# Skills beat prompts\n\nA skill is a **reusable** procedure. Prompts get rewritten each time.\n");
  const [thread] = await threads();
  expect(thread.outdated).toBe(true);
  expect(thread.anchor.quote).toBe("reusable");
});

test("words at the very start of the Artifact stay anchored when what follows changes", async () => {
  const { threads, comment, revise } = await topicProduction("Hello world. More text.\n");
  await comment({ quote: "Hello world", prefix: "", suffix: ". More text.\n" });
  await revise("Hello world! Other text.\n");
  const [thread] = await threads();
  expect(thread.outdated).toBe(false);
  expect(thread.at).toEqual({ start: 0, end: "Hello world".length });
});

test("a Comment on the whole Artifact is never Outdated", async () => {
  const { production, threads, revise } = await topicProduction();
  await call(commentRoute, "POST", `/api/productions/${production.id}/threads`, { artifactId: "topic", body: "Overall." }, { id: production.id });
  await revise("Entirely new text.\n");
  const [thread] = await threads();
  expect(thread.outdated).toBe(false);
  expect(thread.at).toBeUndefined();
});
