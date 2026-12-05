import { expect, test } from "vitest";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { call, productionSetup, skillsDir, write } from "./fixtures/production";
import { openProductions } from "../src/lib/server/productions/productions";
import { POST as createRoute } from "../src/routes/api/productions/+server";
import { GET as artifactsRoute } from "../src/routes/api/productions/[id]/artifacts/+server";
import { GET as threadsRoute } from "../src/routes/api/productions/[id]/threads/+server";
import { GET as reviewRoute, POST as submitRoute } from "../src/routes/api/productions/[id]/review/+server";
import { POST as draftRoute, DELETE as discardAllRoute } from "../src/routes/api/productions/[id]/review/drafts/+server";
import { DELETE as discardRoute } from "../src/routes/api/productions/[id]/review/drafts/[draftId]/+server";

// Draft Comments wait in the user's pending Review, unseen by the agent, until
// the user submits them together with one Verdict.

const TOPIC = "# Skills beat prompts\n\nA skill is a **reusable** procedure.\n";
const ARTICLE = "# The article\n\nSkills are written once and used many times.\n";

async function reviewProduction() {
  const setup = await productionSetup();
  const production = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "Skills" })).body;
  await write(production.folder, "content/TOPIC.md", TOPIC);
  await write(production.folder, "content/ARTICLE.md", ARTICLE);
  setup.messages.length = 0;
  const params = { id: production.id };
  const base = `/api/productions/${production.id}`;
  const draft = (body: unknown) => call(draftRoute, "POST", `${base}/review/drafts`, body, params);
  const review = async () => (await call(reviewRoute, "GET", `${base}/review`, undefined, params)).body;
  const submit = (body: unknown) => call(submitRoute, "POST", `${base}/review`, body, params);
  const discard = (draftId: string) =>
    call(discardRoute, "DELETE", `${base}/review/drafts/${draftId}`, undefined, { ...params, draftId });
  const discardAll = () => call(discardAllRoute, "DELETE", `${base}/review/drafts`, undefined, params);
  const artifacts = async () =>
    Object.fromEntries(((await call(artifactsRoute, "GET", `${base}/artifacts`, undefined, params)).body.artifacts as any[]).map((a) => [a.id, a]));
  const threads = async () => (await call(threadsRoute, "GET", `${base}/threads`, undefined, params)).body;
  const manifest = async () => JSON.parse(await readFile(join(production.folder, "review", "manifest.json"), "utf8"));
  return { ...setup, production, draft, review, submit, discard, discardAll, artifacts, threads, manifest };
}

const onReusable = { quote: "**reusable** procedure", prefix: "A skill is a ", suffix: ".\n" };

test("Draft Comments wait in the pending Review: kept across a restart, unseen by the agent", async () => {
  const { production, draft, review, threads, messages } = await reviewProduction();
  const first = await draft({ artifactId: "topic", anchor: onReusable, body: "Say why it is reusable." });
  expect(first.status).toBe(201);
  expect(first.body).toMatchObject({ artifactId: "topic", path: "content/TOPIC.md", anchor: onReusable, body: "Say why it is reusable." });
  await draft({ artifactId: "article", body: "Too long overall." });

  // Nothing reaches the agent or the Production folder before submission.
  expect(messages).toEqual([]);
  expect(await threads()).toEqual([]);
  expect(await readdir(join(production.folder, "review")).catch(() => [])).toEqual([]);

  // A new process finds the same pending Review.
  const reopened = openProductions({ runtime: { createConversation: async () => ({ id: "x" }), submit: async () => ({}) } });
  try {
    const pending = (await reopened.review(production.id)).drafts;
    expect(pending.map((d: any) => [d.artifactId, d.body])).toEqual([
      ["topic", "Say why it is reusable."],
      ["article", "Too long overall."],
    ]);
  } finally {
    reopened.close();
  }
  expect((await review()).drafts).toHaveLength(2);
});

test("Draft Comments can be discarded one at a time or all together", async () => {
  const { draft, review, discard, discardAll } = await reviewProduction();
  const keep = (await draft({ artifactId: "topic", body: "Keep me." })).body;
  const drop = (await draft({ artifactId: "article", body: "Drop me." })).body;
  expect((await discard(drop.id)).status).toBe(200);
  expect((await review()).drafts.map((d: any) => d.id)).toEqual([keep.id]);
  expect((await discard(drop.id)).status).toBe(404);
  expect((await discardAll()).status).toBe(200);
  expect((await review()).drafts).toEqual([]);
});

test("Draft Comments are checked like a single Comment", async () => {
  const { draft, review } = await reviewProduction();
  expect((await draft({ artifactId: "narration", body: "x" })).status).toBe(404);
  expect((await draft({ artifactId: "topic", body: " " })).status).toBe(400);
  expect((await draft({ artifactId: "topic", body: "x", anchor: { quote: "not there", prefix: "", suffix: "" } })).status).toBe(409);
  expect((await review()).drafts).toEqual([]);
});

test("submitting a Review across Artifacts writes Threads and the manifest, and sends one message", async () => {
  const { draft, submit, review, threads, manifest, messages, production, artifacts } = await reviewProduction();
  await draft({ artifactId: "topic", anchor: onReusable, body: "Say why it is reusable." });
  await draft({ artifactId: "article", body: "Too long overall." });
  const { topic, article } = await artifacts();

  const submitted = await submit({ verdict: "request_changes", summary: "Close, but tighten it." });
  expect(submitted.status).toBe(201);
  const reviewRecord = submitted.body;
  expect(reviewRecord).toMatchObject({ verdict: "request_changes", summary: "Close, but tighten it." });
  expect(reviewRecord.artifacts).toEqual([
    { id: "topic", path: "content/TOPIC.md", digest: topic.digest },
    { id: "article", path: "content/ARTICLE.md", digest: article.digest },
  ]);

  // The Draft Comments became Threads, and the pending Review is empty.
  const created = await threads();
  expect(created.map((t: any) => [t.artifactId, t.comments[0].body])).toEqual([
    ["topic", "Say why it is reusable."],
    ["article", "Too long overall."],
  ]);
  expect(created[0].anchor).toEqual(onReusable);
  expect(reviewRecord.threads).toEqual(created.map((t: any) => t.id));
  expect((await review()).drafts).toEqual([]);
  expect((await review()).reviews.map((r: any) => r.id)).toEqual([reviewRecord.id]);

  // Recorded in the Production folder, where outside agents can read it.
  const record = await manifest();
  expect(record.schema).toBe("boring-video/review@1");
  expect(record.reviews).toEqual([reviewRecord]);
  expect(record.reviewed).toMatchObject({ topic: { digest: topic.digest }, article: { digest: article.digest } });
  expect(record.approvals).toEqual({});

  // Exactly one message, carrying every Comment, the Verdict and the summary.
  expect(messages).toHaveLength(1);
  const [message] = messages;
  expect(message.conversationId).toBe(production.conversationId);
  for (const text of ["Request Changes", "Close, but tighten it.", "Say why it is reusable.", "Too long overall.", "> **reusable** procedure", "content/TOPIC.md", "content/ARTICLE.md"])
    expect(message.content).toContain(text);
  for (const thread of created) expect(message.content).toContain(`review/threads/${thread.id}.md`);
});

test("Approve records an Approval bound to the reviewed version, which goes Stale when the file changes", async () => {
  const { submit, artifacts, manifest, messages, production } = await reviewProduction();
  const before = await artifacts();
  expect(before.topic.review).toEqual({});

  const approved = await submit({ verdict: "approve", artifacts: [{ id: "topic", digest: before.topic.digest }] });
  expect(approved.status).toBe(201);
  const record = await manifest();
  expect(record.approvals.topic).toMatchObject({ digest: before.topic.digest, reviewId: approved.body.id });
  expect(record.reviewed.topic.digest).toBe(before.topic.digest);
  expect(messages).toHaveLength(1);
  expect(messages[0].content).toContain("Approve");

  const after = await artifacts();
  expect(after.topic.review).toMatchObject({ reviewedVersion: before.topic.digest, approval: { stale: false } });
  expect(after.article.review).toEqual({});

  await writeFile(join(production.folder, "content", "TOPIC.md"), TOPIC.replace("reusable", "repeatable"));
  const changed = await artifacts();
  expect(changed.topic.review.approval).toMatchObject({ stale: true });
  expect(changed.topic.review.reviewedVersion).toBe(before.topic.digest);
});

test("Approve refuses a version the user did not see", async () => {
  const { submit, artifacts, manifest, production } = await reviewProduction();
  const seen = (await artifacts()).topic.digest;
  await writeFile(join(production.folder, "content", "TOPIC.md"), "# Rewritten while you read\n");
  const refused = await submit({ verdict: "approve", artifacts: [{ id: "topic", digest: seen }] });
  expect(refused.status).toBe(409);
  await expect(manifest()).rejects.toThrow();
});

test("Request Changes and Comment only never approve", async () => {
  const { submit, draft, artifacts, manifest } = await reviewProduction();
  const { topic } = await artifacts();
  await draft({ artifactId: "topic", body: "One note." });
  expect((await submit({ verdict: "comment", artifacts: [{ id: "topic", digest: topic.digest }] })).status).toBe(201);
  expect((await submit({ verdict: "request_changes", summary: "Redo it.", artifacts: [{ id: "topic", digest: topic.digest }] })).status).toBe(201);
  const record = await manifest();
  expect(record.reviews.map((r: any) => r.verdict)).toEqual(["comment", "request_changes"]);
  expect(record.approvals).toEqual({});
  expect((await artifacts()).topic.review).toEqual({ reviewedVersion: topic.digest });
});

test("a Review needs a Verdict, something reviewed, and words unless it approves", async () => {
  const { submit, artifacts } = await reviewProduction();
  const { topic } = await artifacts();
  const reviewed = [{ id: "topic", digest: topic.digest }];
  expect((await submit({ verdict: "lgtm", artifacts: reviewed })).status).toBe(400);
  expect((await submit({ verdict: "approve" })).status).toBe(400);
  expect((await submit({ verdict: "request_changes", artifacts: reviewed })).status).toBe(400);
  expect((await submit({ verdict: "comment", summary: "  ", artifacts: reviewed })).status).toBe(400);
  expect((await submit({ verdict: "approve", artifacts: [{ id: "narration", digest: "x" }] })).status).toBe(404);
});

const run = promisify(execFile);

test("the agent cannot approve through the review helper", async () => {
  const { production, artifacts, manifest } = await reviewProduction();
  const helper = join(skillsDir, "boring-video", "scripts", "review.mjs");
  await expect(run(process.execPath, [helper, "approve", "topic"], { cwd: production.folder })).rejects.toMatchObject({ code: 2 });
  await expect(manifest()).rejects.toThrow();
  expect((await artifacts()).topic.review).toEqual({});
});
