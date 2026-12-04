import { expect, test } from "vitest";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { call, productionSetup, skillsDir, write } from "./fixtures/production";
import { openProductions } from "../src/lib/server/productions/productions";
import { POST as createRoute } from "../src/routes/api/productions/+server";
import { GET as artifactsRoute } from "../src/routes/api/productions/[id]/artifacts/+server";
import { GET as changesRoute } from "../src/routes/api/productions/[id]/artifacts/[artifactId]/changes/+server";
import { GET as threadsRoute } from "../src/routes/api/productions/[id]/threads/+server";
import { POST as threadRoute } from "../src/routes/api/productions/[id]/threads/[threadId]/+server";
import { POST as submitRoute } from "../src/routes/api/productions/[id]/review/+server";
import { POST as draftRoute } from "../src/routes/api/productions/[id]/review/drafts/+server";

// Returning to a text Artifact the agent revised, the user first sees what
// changed since their Reviewed Version, and which of their Threads the
// Revision addressed.

const run = promisify(execFile);

const TOPIC = [
  "# Skills beat prompts",
  "",
  "A skill is a **reusable** procedure.",
  "",
  "It is written once.",
  "",
  "Agents load it when needed.",
  "",
].join("\n");

async function revisedProduction() {
  const setup = await productionSetup();
  const production = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "Skills" })).body;
  const folder = production.folder;
  await write(folder, "content/TOPIC.md", TOPIC);
  await write(folder, "content/ARTICLE.md", "# Article\n\nSkills are reusable.\n");
  const params = { id: production.id };
  const base = `/api/productions/${production.id}`;
  const changes = async (artifactId: string) =>
    call(changesRoute, "GET", `${base}/artifacts/${artifactId}/changes`, undefined, { ...params, artifactId });
  const draft = (body: unknown) => call(draftRoute, "POST", `${base}/review/drafts`, body, params);
  const submit = (body: unknown) => call(submitRoute, "POST", `${base}/review`, body, params);
  const digest = async (artifactId: string) =>
    ((await call(artifactsRoute, "GET", `${base}/artifacts`, undefined, params)).body.artifacts as any[]).find((a) => a.id === artifactId).digest;
  const threads = async () => (await call(threadsRoute, "GET", `${base}/threads`, undefined, params)).body as any[];
  const helper = (...args: string[]) => run(process.execPath, [join(skillsDir, "boring-video", "scripts", "review.mjs"), ...args], { cwd: folder });
  const resolve = (threadId: string) => call(threadRoute, "POST", `${base}/threads/${threadId}`, { op: "resolve" }, { ...params, threadId });
  return { ...setup, production, folder, changes, draft, submit, digest, threads, helper, resolve };
}

/** The changed lines of a difference, as "-old" and "+new". */
const edits = (hunks: any[]) => hunks.flatMap((h) => h.lines.filter((l: any) => l.kind !== "same").map((l: any) => `${l.kind === "add" ? "+" : "-"}${l.text}`));

test("an Artifact without a Reviewed Version shows no difference", async () => {
  const { changes } = await revisedProduction();
  const response = await changes("topic");
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ changed: false, hunks: [], addressed: [] });
});

test("a revised Artifact shows the difference from the Reviewed Version, and the Threads the Revision addressed", async () => {
  const { draft, submit, changes, folder, helper, threads, digest } = await revisedProduction();
  const reviewed = await digest("topic");
  await draft({ artifactId: "topic", anchor: { quote: "**reusable** procedure", prefix: "A skill is a ", suffix: ".\n" }, body: "Say why." });
  await draft({ artifactId: "topic", anchor: { quote: "written once", prefix: "It is ", suffix: ".\n" }, body: "By whom?" });
  await draft({ artifactId: "topic", anchor: { quote: "load it", prefix: "Agents ", suffix: " when" }, body: "Fine, but check." });
  expect((await submit({ verdict: "request_changes", summary: "Tighten it." })).status).toBe(201);

  // Reviewed and not yet revised: nothing changed.
  expect((await changes("topic")).body).toMatchObject({ changed: false, hunks: [], reviewedVersion: { digest: reviewed } });

  // The agent rewrites one line and answers two Threads.
  const [why, byWhom, check] = await threads();
  await writeFile(join(folder, "content/TOPIC.md"), TOPIC.replace("A skill is a **reusable** procedure.", "A skill is a procedure you can run again."));
  await helper("reply", why.id, "Reworded to say why.");
  await helper("reply", byWhom.id, "By the author, once; left as is.");

  const { status, body } = await changes("topic");
  expect(status).toBe(200);
  expect(body.changed).toBe(true);
  expect(body.reviewedVersion).toMatchObject({ digest: reviewed });
  expect(body.current).toBe(await digest("topic"));
  expect(edits(body.hunks)).toEqual(["-A skill is a **reusable** procedure.", "+A skill is a procedure you can run again."]);
  // Context around the change, with line numbers in both versions.
  expect(body.hunks[0].lines[0]).toEqual({ kind: "same", text: "# Skills beat prompts", old: 1, new: 1 });
  expect(body.hunks[0].lines.find((l: any) => l.kind === "add")).toMatchObject({ new: 3 });
  // Addressed: the Thread replied to and made Outdated, and the one only replied to. Not the untouched one.
  expect(body.addressed).toEqual([
    { threadId: why.id, replied: true, outdated: true },
    { threadId: byWhom.id, replied: true, outdated: false },
  ]);
  expect(body.addressed.map((a: any) => a.threadId)).not.toContain(check.id);
});

test("a Thread made Outdated without a reply is addressed too; resolved Threads are not listed", async () => {
  const { draft, submit, changes, folder, threads, resolve } = await revisedProduction();
  await draft({ artifactId: "topic", anchor: { quote: "written once", prefix: "It is ", suffix: ".\n" }, body: "By whom?" });
  await draft({ artifactId: "topic", anchor: { quote: "load it", prefix: "Agents ", suffix: " when" }, body: "Load when?" });
  await submit({ verdict: "comment" });
  const [once, load] = await threads();
  await writeFile(join(folder, "content/TOPIC.md"), TOPIC.replace("It is written once.", "Its author writes it a single time.").replace("load it", "fetch it"));
  expect((await resolve(load.id)).status).toBe(200);
  const body = (await changes("topic")).body;
  expect(body.addressed).toEqual([{ threadId: once.id, replied: false, outdated: true }]);
});

test("the Reviewed Version is kept: the difference survives further Revisions and a restart", async () => {
  const { draft, submit, changes, folder, production } = await revisedProduction();
  await draft({ artifactId: "topic", body: "Shorter, please." });
  await submit({ verdict: "request_changes" });
  await writeFile(join(folder, "content/TOPIC.md"), TOPIC.replace("It is written once.\n\n", ""));
  await writeFile(join(folder, "content/TOPIC.md"), TOPIC.replace("It is written once.\n\n", "").replace("Agents", "Agents always"));
  expect(edits((await changes("topic")).body.hunks)).toEqual([
    "-It is written once.",
    "-",
    "-Agents load it when needed.",
    "+Agents always load it when needed.",
  ]);

  const reopened = openProductions({ runtime: { createConversation: async () => ({ id: "x" }), submit: async () => ({}) } });
  try {
    const again = await reopened.changes(production.id, "topic");
    expect(again.changed).toBe(true);
    expect(edits(again.hunks)).toHaveLength(4);
  } finally {
    reopened.close();
  }
});

test("a Review on a version that changed before submitting still shows the difference from that version", async () => {
  const { draft, submit, changes, folder, digest } = await revisedProduction();
  const seen = await digest("topic");
  await draft({ artifactId: "topic", body: "Too vague." });
  // The agent revises while the Draft Comment waits in the pending Review.
  await writeFile(join(folder, "content/TOPIC.md"), TOPIC.replace("Agents load it", "Agents fetch it"));
  await submit({ verdict: "request_changes" });
  const body = (await changes("topic")).body;
  expect(body.reviewedVersion.digest).toBe(seen);
  expect(edits(body.hunks)).toEqual(["-Agents load it when needed.", "+Agents fetch it when needed."]);
});

test("unknown Artifacts are not found", async () => {
  const { changes } = await revisedProduction();
  expect((await changes("nope")).status).toBe(404);
});

test("the difference shows when a revision only removes the final newline", async () => {
  const { draft, submit, changes, folder } = await revisedProduction();
  await draft({ artifactId: "topic", body: "Check formatting." });
  expect((await submit({ verdict: "comment" })).status).toBe(201);
  await write(folder, "content/TOPIC.md", TOPIC.slice(0, -1));
  const { body } = await changes("topic");
  expect(body.changed).toBe(true);
  expect(edits(body.hunks)).toEqual(["-"]);
});
