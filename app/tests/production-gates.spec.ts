import { expect, test } from "vitest";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { call, productionSetup, skillsDir, write } from "./fixtures/production";
import { POST as createRoute } from "../src/routes/api/productions/+server";
import { GET as artifactsRoute } from "../src/routes/api/productions/[id]/artifacts/+server";
import { GET as inboxRoute } from "../src/routes/api/productions/[id]/inbox/+server";
import { POST as submitRoute } from "../src/routes/api/productions/[id]/review/+server";
import { POST as draftRoute } from "../src/routes/api/productions/[id]/review/drafts/+server";

// The agent stops at Review Points: it raises Review Requests with the review
// helper, they wait in the user's Inbox, and it moves past a Review Point the
// first time only once every Artifact of it is approved.

const run = promisify(execFile);

async function gatedProduction() {
  const setup = await productionSetup();
  const production = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "Skills" })).body;
  const folder = production.folder;
  for (const [path, text] of [
    ["content/RESEARCH.md", "# Research\n"],
    ["content/TOPIC.md", "# Topic\n\nSkills beat prompts.\n"],
    ["content/ARTICLE.md", "# Article\n\nSkills are reusable.\n"],
    ["BEATS.md", "# Beats\n"],
  ])
    await write(folder, path, text);
  setup.messages.length = 0;
  const params = { id: production.id };
  const base = `/api/productions/${production.id}`;
  const helper = async (...args: string[]) => (await run(process.execPath, [join(skillsDir, "boring-video", "scripts", "review.mjs"), ...args], { cwd: folder })).stdout;
  const gates = async () => Object.fromEntries((JSON.parse(await helper("gates", "--json")) as any[]).map((g) => [g.id, g]));
  const inbox = async () => (await call(inboxRoute, "GET", `${base}/inbox`, undefined, params)).body;
  const catalog = async () => (await call(artifactsRoute, "GET", `${base}/artifacts`, undefined, params)).body;
  const digests = async () => Object.fromEntries((await catalog()).artifacts.map((a: any) => [a.id, a.digest]));
  const approve = async (...ids: string[]) => {
    const current = await digests();
    const response = await call(submitRoute, "POST", `${base}/review`, { verdict: "approve", artifacts: ids.map((id) => ({ id, digest: current[id] })) }, params);
    expect(response.status).toBe(201);
    return response.body;
  };
  return { ...setup, production, folder, params, base, helper, gates, inbox, catalog, approve };
}

test("a Review Request raised with the helper waits in the Inbox until a Review covers it", async () => {
  const { helper, inbox, approve, base, params } = await gatedProduction();
  const raised = await helper("request", "topic", "content/ARTICLE.md", "--note", "Topic and Article are ready.");
  const [request] = (await inbox()).requests;
  expect(raised).toContain(request.id);
  expect(request).toMatchObject({
    note: "Topic and Article are ready.",
    artifacts: [
      { id: "topic", path: "content/TOPIC.md" },
      { id: "article", path: "content/ARTICLE.md" },
    ],
  });
  expect(request.id).toMatch(/^q[0-9a-f]{8}$/);

  // A Review on only part of the Request leaves it waiting.
  await approve("topic");
  expect((await inbox()).requests.map((r: any) => r.id)).toEqual([request.id]);

  // A Review covering all of it, whatever the Verdict, answers it.
  await call(draftRoute, "POST", `${base}/review/drafts`, { artifactId: "article", body: "Tighten the ending." }, params);
  await call(submitRoute, "POST", `${base}/review`, { verdict: "request_changes" }, params);
  expect((await inbox()).requests).toEqual([]);
});

test("a Review Request can name a whole Review Point, and refuses Artifacts that do not exist", async () => {
  const { helper, inbox } = await gatedProduction();
  await helper("request", "--review-point", "what-to-say");
  const [request] = (await inbox()).requests;
  expect(request.artifacts.map((a: any) => a.id)).toEqual(["topic", "article"]);
  await expect(helper("request", "narration")).rejects.toMatchObject({ code: 1 });
  await expect(helper("request")).rejects.toMatchObject({ code: 2 });
  expect((await inbox()).requests).toHaveLength(1);
});

test("a Review Point's Gate passes only once every Artifact declared for it is present and approved", async () => {
  const { gates, approve, folder, catalog } = await gatedProduction();
  const before = await gates();
  expect(before["what-to-say"]).toMatchObject({ passed: false, missing: ["narration"] });
  expect(before["what-to-say"].artifacts).toEqual([
    { id: "topic", path: "content/TOPIC.md", approval: "none" },
    { id: "article", path: "content/ARTICLE.md", approval: "none" },
  ]);

  // Approving what exists is not enough while Narration is missing.
  await approve("topic", "article");
  expect((await gates())["what-to-say"]).toMatchObject({ passed: false, missing: ["narration"] });

  await write(folder, "NARRATION.md", "# Narration\n\nSpoken words.\n");
  expect((await gates())["what-to-say"].passed).toBe(false);
  await approve("narration");
  const passed = (await gates())["what-to-say"];
  expect(passed).toMatchObject({ passed: true, missing: [] });
  expect(passed.passedAt).toEqual(expect.any(String));
  expect((await catalog()).gates["what-to-say"]).toMatchObject({ passed: true });

  // Other Review Points stay closed.
  expect((await gates())["picture"].passed).toBe(false);
});

test("Intermediate Artifacts never hold a Gate back", async () => {
  const { gates, approve, folder } = await gatedProduction();
  await write(folder, "NARRATION.md", "# Narration\n");
  // Research and the Storyline (BEATS.md) are present and never approved.
  await approve("topic", "article", "narration");
  const gate = (await gates())["what-to-say"];
  expect(gate.passed).toBe(true);
  expect(gate.artifacts.map((a: any) => a.id)).toEqual(["topic", "article", "narration"]);
});

test("a Revision after the Gate passed makes the Approval Stale but never closes the Gate again", async () => {
  const { gates, approve, folder, catalog } = await gatedProduction();
  await write(folder, "NARRATION.md", "# Narration\n");
  await approve("topic", "article", "narration");
  await writeFile(join(folder, "content", "TOPIC.md"), "# Topic, revised\n");
  const gate = (await gates())["what-to-say"];
  expect(gate.passed).toBe(true);
  expect(gate.artifacts.find((a: any) => a.id === "topic").approval).toBe("stale");
  expect((await catalog()).artifacts.find((a: any) => a.id === "topic").review.approval.stale).toBe(true);
});

test("messages for Reviews state each Gate, and the helper reports it when raising a Request", async () => {
  const { helper, approve, messages, folder } = await gatedProduction();
  const raised = await helper("request", "topic");
  expect(raised).toContain("What to Say");
  expect(raised).toMatch(/What to Say: closed/);

  await approve("topic", "article");
  expect(messages.at(-1)!.content).toMatch(/What to Say: closed/);
  expect(messages.at(-1)!.content).toContain("Narration");

  await write(folder, "NARRATION.md", "# Narration\n");
  await approve("narration");
  expect(messages.at(-1)!.content).toMatch(/What to Say: passed/);
  // A Review that answers a Request says so.
  expect(messages.at(-1)!.content).not.toContain("Review Request q");
});

test("a Review that answers a Request names it in the agent's message", async () => {
  const { helper, approve, messages, inbox } = await gatedProduction();
  await helper("request", "topic");
  const [request] = (await inbox()).requests;
  await approve("topic");
  expect(messages.at(-1)!.content).toContain(`Review Request ${request.id}`);
});
