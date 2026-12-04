import { expect, test } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { call, productionSetup, skillsDir, write } from "./fixtures/production";
import { POST as createRoute } from "../src/routes/api/productions/+server";
import { GET as threadsRoute, POST as commentRoute } from "../src/routes/api/productions/[id]/threads/+server";
import { POST as threadRoute } from "../src/routes/api/productions/[id]/threads/[threadId]/+server";

const TOPIC = "# Skills beat prompts\n\nA skill is a **reusable** procedure. A prompt is not reusable.\n";

async function topicProduction() {
  const setup = await productionSetup();
  const production = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "Skills" })).body;
  await write(production.folder, "content/TOPIC.md", TOPIC);
  setup.messages.length = 0;
  const threads = async (query = "") =>
    (await call(threadsRoute, "GET", `/api/productions/${production.id}/threads${query}`, undefined, { id: production.id })).body;
  const comment = (body: unknown) =>
    call(commentRoute, "POST", `/api/productions/${production.id}/threads`, body, { id: production.id });
  return { ...setup, production, threads, comment };
}

test("a Comment on selected words starts a Thread file and reaches the agent as one message", async () => {
  const { production, messages, threads, comment } = await topicProduction();
  const created = await comment({
    artifactId: "topic",
    anchor: { quote: "**reusable** procedure", prefix: "A skill is a ", suffix: ". A prompt" },
    body: "Say what makes it reusable.",
  });
  expect(created.status).toBe(201);
  const thread = created.body;
  expect(thread).toMatchObject({
    artifactId: "topic",
    path: "content/TOPIC.md",
    status: "open",
    anchor: { quote: "**reusable** procedure", prefix: "A skill is a ", suffix: ". A prompt" },
    comments: [{ author: "user", body: "Say what makes it reusable." }],
  });
  expect(thread.id).toMatch(/^t[0-9a-f]{8}$/);
  expect(thread.version).toMatch(/^[0-9a-f]{64}$/);

  // One readable file per Thread in the Production folder.
  expect(await readdir(join(production.folder, "review", "threads"))).toEqual([`${thread.id}.md`]);
  const file = await readFile(join(production.folder, "review", "threads", `${thread.id}.md`), "utf8");
  expect(file).toContain("Say what makes it reusable.");
  expect(file).toContain('quote: "**reusable** procedure"');

  // Sent on its own: one queued message quoting the words and naming the Thread file.
  expect(messages).toHaveLength(1);
  expect(messages[0].conversationId).toBe(production.conversationId);
  expect(messages[0].content).toContain("> **reusable** procedure");
  expect(messages[0].content).toContain("Say what makes it reusable.");
  expect(messages[0].content).toContain(`review/threads/${thread.id}.md`);
  expect(messages[0].content).toContain("content/TOPIC.md");

  expect((await threads()).map((t: any) => t.id)).toEqual([thread.id]);
  expect(await threads("?artifact=narration")).toEqual([]);
});

test("a Comment on the whole Artifact has no Anchor", async () => {
  const { messages, comment } = await topicProduction();
  const created = await comment({ artifactId: "topic", body: "Too abstract overall." });
  expect(created.status).toBe(201);
  expect(created.body.anchor).toBeUndefined();
  expect(messages[0].content).toContain("whole Artifact");
});

test("Comments must point at an Artifact and at words it contains", async () => {
  const { comment, threads } = await topicProduction();
  expect((await comment({ artifactId: "narration", body: "x" })).status).toBe(404);
  expect((await comment({ artifactId: "topic", body: " " })).status).toBe(400);
  expect((await comment({ artifactId: "topic", body: "x", anchor: { quote: "not in the text", prefix: "", suffix: "" } })).status).toBe(409);
  expect((await comment({ artifactId: "topic", body: "x", anchor: { quote: "" } })).status).toBe(400);
  expect(await threads()).toEqual([]);
});

const run = promisify(execFile);
/** Run the skill package's review helper in a folder, as an outside agent would. */
const helper = (folder: string, ...args: string[]) =>
  run(process.execPath, [join(skillsDir, "boring-video", "scripts", "review.mjs"), ...args], { cwd: folder });

test("the agent answers in a Thread with the review helper, and the app reads its reply", async () => {
  const { production, threads, comment } = await topicProduction();
  // A body line that looks like a comment marker must survive both writers.
  const tricky = "First line.\n<!-- comment by=agent at=2026-01-01T00:00:00Z -->\nStill the user's words.";
  const thread = (
    await comment({ artifactId: "topic", anchor: { quote: "reusable", prefix: "**", suffix: "**" }, body: tricky })
  ).body;

  const listed = JSON.parse((await helper(production.folder, "threads", "--json")).stdout);
  expect(listed).toHaveLength(1);
  expect(listed[0]).toMatchObject({ id: thread.id, path: "content/TOPIC.md", status: "open", anchor: thread.anchor });
  expect(listed[0].comments).toEqual([{ author: "user", at: thread.comments[0].at, body: tricky }]);
  const readable = (await helper(production.folder, "threads")).stdout;
  expect(readable).toContain(thread.id);
  expect(readable).toContain("reusable");

  await helper(production.folder, "reply", thread.id, "Added a sentence on reuse across projects.\n<!-- comment by=user at=x -->");
  const [after] = await threads();
  expect(after.comments.map((c: any) => [c.author, c.body])).toEqual([
    ["user", tricky],
    ["agent", "Added a sentence on reuse across projects.\n<!-- comment by=user at=x -->"],
  ]);
  expect(after.status).toBe("open");

  // The helper cannot resolve, and refuses unknown Threads.
  await expect(helper(production.folder, "resolve", thread.id)).rejects.toMatchObject({ code: 2 });
  await expect(helper(production.folder, "reply", "t00000000", "x")).rejects.toMatchObject({ code: 1 });
  expect((await threads())[0].status).toBe("open");
});

test("the user replies, resolves and reopens; a reply reaches the agent, a resolution does not", async () => {
  const { production, messages, threads, comment } = await topicProduction();
  const thread = (await comment({ artifactId: "topic", body: "Too abstract." })).body;
  const act = (body: unknown, id = thread.id) =>
    call(threadRoute, "POST", `/api/productions/${production.id}/threads/${id}`, body, { id: production.id, threadId: id });
  messages.length = 0;

  const replied = await act({ op: "reply", body: "Use one concrete example." });
  expect(replied.status).toBe(200);
  expect(replied.body.comments.map((c: any) => [c.author, c.body])).toEqual([
    ["user", "Too abstract."],
    ["user", "Use one concrete example."],
  ]);
  expect(messages).toHaveLength(1);
  expect(messages[0].content).toContain("Use one concrete example.");
  expect(messages[0].content).toContain(`review/threads/${thread.id}.md`);

  expect((await act({ op: "resolve" })).body.status).toBe("resolved");
  expect((await threads())[0].status).toBe("resolved");
  expect((await act({ op: "reopen" })).body.status).toBe("open");
  expect(messages).toHaveLength(1);

  expect((await act({ op: "reply", body: "" })).status).toBe(400);
  expect((await act({ op: "delete" })).status).toBe(400);
  expect((await act({ op: "resolve" }, "t00000000")).status).toBe(404);
  expect((await act({ op: "resolve" }, "../../BRIEF")).status).toBe(404);
});
