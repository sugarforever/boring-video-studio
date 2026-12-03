import { afterEach, expect, test, vi } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { openProductions, type ProductionRuntime } from "../src/lib/server/productions/productions";
import { GET as listRoute, POST as createRoute } from "../src/routes/api/productions/+server";
import { GET as folderRoute, PUT as setFolderRoute } from "../src/routes/api/productions/folder/+server";
import { POST as openRoute } from "../src/routes/api/productions/open/+server";
import { GET as detailRoute } from "../src/routes/api/productions/[id]/+server";
import { GET as artifactsRoute } from "../src/routes/api/productions/[id]/artifacts/+server";
import { GET as fileRoute } from "../src/routes/api/productions/[id]/files/[...path]/+server";

const state = globalThis as typeof globalThis & { __productions?: ReturnType<typeof openProductions> };
const cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  delete state.__productions;
  vi.unstubAllEnvs();
});

// The agent is faked at the runtime edge: conversations are ids that remember
// their working folder, messages are recorded. Every file the app writes is real.
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "productions-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", join(dir, "data"));
  // The real skill package, so the app is tested against its actual declaration.
  vi.stubEnv("BORING_VIDEO_SKILLS_DIR", join(import.meta.dirname, "..", "..", "skills", "boring-video"));
  const conversations: { id: string; workingFolder: string }[] = [];
  const messages: { conversationId: string; requestId: string; content: string }[] = [];
  const runtime: ProductionRuntime = {
    async createConversation(workingFolder) {
      const conversation = { id: `conversation-${conversations.length + 1}`, workingFolder };
      conversations.push(conversation);
      return { id: conversation.id };
    },
    async submit(conversationId, requestId, content) {
      messages.push({ conversationId, requestId, content });
      return { id: requestId };
    },
  };
  const open = () => (state.__productions = openProductions({ runtime }));
  cleanup.push(() => state.__productions?.close());
  open();
  const root = join(dir, "Productions");
  await call(setFolderRoute, "PUT", "/api/productions/folder", { folder: root });
  return { dir, root, conversations, messages, open };
}

async function call(handler: (event: any) => Promise<Response> | Response, method: string, path: string, body?: unknown, params = {}) {
  const request = new Request(`http://127.0.0.1:4000${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:4000" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await handler({ request, params, url: new URL(request.url) });
  return { status: response.status, body: await response.json() };
}

test("starting a Production from a Topic makes its folder, Brief and agent conversation", async () => {
  const { root, conversations, messages } = await setup();
  const created = await call(createRoute, "POST", "/api/productions", {
    startingPoint: "topic",
    topic: "Why agent skills beat long prompts\nFor developers who already use Claude Code.",
  });
  expect(created.status).toBe(201);
  expect(created.body.title).toBe("Why agent skills beat long prompts");
  expect(created.body.startingPoint).toBe("topic");

  // A readable folder named by date and title, under the Productions folder.
  const today = new Date().toISOString().slice(0, 10);
  expect(created.body.folder).toBe(join(root, `${today}-Why agent skills beat long prompts`));
  expect(await readdir(root)).toEqual([`${today}-Why agent skills beat long prompts`]);

  // The Brief records what was asked and where the Production started.
  const brief = await readFile(join(created.body.folder, "BRIEF.md"), "utf8");
  expect(brief).toContain("Starting Point: Topic");
  expect(brief).toContain("For developers who already use Claude Code.");

  // The agent works in the Production folder and receives the request.
  expect(conversations).toEqual([{ id: created.body.conversationId, workingFolder: created.body.folder }]);
  expect(messages).toHaveLength(1);
  expect(messages[0].conversationId).toBe(created.body.conversationId);
  expect(messages[0].content).toMatch(/^\$boring-video /);
  expect(messages[0].content).toContain("Why agent skills beat long prompts");
  expect(messages[0].content).toContain("BRIEF.md");

  const list = await call(listRoute, "GET", "/api/productions");
  expect(list.body.map((p: any) => p.id)).toEqual([created.body.id]);
});

test("an existing folder opens as a Production without changing its files", async () => {
  const { dir, conversations, messages } = await setup();
  const folder = join(dir, "started-in-claude-code");
  await mkdir(join(folder, "content"), { recursive: true });
  await writeFile(join(folder, "content", "TOPIC.md"), "# Topic\n");
  const before = (await readdir(folder, { recursive: true })).sort();

  const opened = await call(openRoute, "POST", "/api/productions/open", { folder });
  expect(opened.status).toBe(201);
  expect(opened.body).toMatchObject({ title: "started-in-claude-code", folder });
  expect(opened.body.startingPoint).toBeUndefined();
  expect((await readdir(folder, { recursive: true })).sort()).toEqual(before);

  // A new conversation works in the folder and recovers progress from its files.
  expect(conversations).toEqual([{ id: opened.body.conversationId, workingFolder: folder }]);
  expect(messages).toHaveLength(1);
  expect(messages[0].content).toMatch(/^\$boring-video /);
  expect(messages[0].content).toContain("existing files");

  // Opening the same folder again returns the same Production.
  const again = await call(openRoute, "POST", "/api/productions/open", { folder: folder + "/" });
  expect(again.body.id).toBe(opened.body.id);
  expect(conversations).toHaveLength(1);

  expect((await call(detailRoute, "GET", `/api/productions/${opened.body.id}`, undefined, { id: opened.body.id })).body)
    .toEqual(opened.body);
  expect((await call(openRoute, "POST", "/api/productions/open", { folder: join(dir, "missing") })).status).toBe(400);
  expect((await call(openRoute, "POST", "/api/productions/open", { folder: "relative/path" })).status).toBe(400);
});

test("the Production list survives restart and is rebuilt from the Productions folder", async () => {
  const { dir, root, open } = await setup();
  const a = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "First topic" })).body;
  const b = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "First topic" })).body;
  expect(b.folder).toBe(a.folder + "-2");

  state.__productions!.close();
  open();
  expect((await call(listRoute, "GET", "/api/productions")).body.map((p: any) => p.id).sort()).toEqual([a.id, b.id].sort());

  // Losing the app's index loses nothing: Productions are found again from their folders.
  state.__productions!.close();
  await rm(join(dir, "data", "productions.sqlite"));
  open();
  await call(setFolderRoute, "PUT", "/api/productions/folder", { folder: root });
  const rebuilt = (await call(listRoute, "GET", "/api/productions")).body;
  expect(rebuilt.map((p: any) => p.folder).sort()).toEqual([a.folder, b.folder].sort());
  expect(rebuilt.map((p: any) => p.title)).toEqual(["First topic", "First topic"]);
  expect(rebuilt.every((p: any) => p.startingPoint === "topic")).toBe(true);
});

test("the Productions folder defaults to ~/Movies/Boring Video and changing it affects only new Productions", async () => {
  const { dir, root } = await setup();
  state.__productions!.close();
  await rm(join(dir, "data"), { recursive: true, force: true });
  state.__productions = openProductions({ runtime: { createConversation: async () => ({ id: "c" }), submit: async () => ({}) } });
  expect((await call(folderRoute, "GET", "/api/productions/folder")).body).toEqual({
    folder: join(homedir(), "Movies", "Boring Video"),
  });

  await call(setFolderRoute, "PUT", "/api/productions/folder", { folder: root });
  const first = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "Old place" })).body;
  const elsewhere = join(dir, "Elsewhere");
  expect((await call(setFolderRoute, "PUT", "/api/productions/folder", { folder: elsewhere })).body).toEqual({ folder: elsewhere });
  const second = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "New place" })).body;

  expect(first.folder.startsWith(root + "/")).toBe(true);
  expect(second.folder.startsWith(elsewhere + "/")).toBe(true);
  expect((await call(listRoute, "GET", "/api/productions")).body.map((p: any) => p.folder).sort()).toEqual(
    [first.folder, second.folder].sort(),
  );
  expect((await call(setFolderRoute, "PUT", "/api/productions/folder", { folder: "Movies" })).status).toBe(400);
});

async function write(folder: string, path: string, text: string) {
  await mkdir(join(folder, path, ".."), { recursive: true });
  await writeFile(join(folder, path), text);
}

test("a Production lists the Artifacts its skills declare, grouped by Review Point, as they are written", async () => {
  await setup();
  const production = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "Skills" })).body;
  const artifacts = async () =>
    (await call(artifactsRoute, "GET", `/api/productions/${production.id}/artifacts`, undefined, { id: production.id })).body;

  const empty = await artifacts();
  expect(empty.reviewPoints.map((r: any) => r.label)).toEqual(["What to Say", "How It Sounds", "Picture", "Whole Video"]);
  expect(empty.artifacts).toEqual([]);

  await write(production.folder, "content/RESEARCH.md", "# Research\n");
  await write(production.folder, "content/TOPIC.md", "# Topic\n");
  await write(production.folder, "scenes/s02/SCENE.md", "# Scene 2\n");
  await write(production.folder, "scenes/s01/SCENE.md", "# Scene 1\n");
  await write(production.folder, "renders/final.mp4", "not really a video");
  await write(production.folder, "notes.txt", "undeclared files are not Artifacts");
  const listed = await artifacts();
  expect(listed.artifacts.map((a: any) => [a.id, a.label, a.path, a.kind, a.reviewPoint])).toEqual([
    ["research", "Research", "content/RESEARCH.md", "text", null],
    ["topic", "Topic", "content/TOPIC.md", "text", "what-to-say"],
    ["scene:s01", "Scene s01", "scenes/s01/SCENE.md", "composition", "picture"],
    ["scene:s02", "Scene s02", "scenes/s02/SCENE.md", "composition", "picture"],
    ["video:final", "Video final", "renders/final.mp4", "video", "whole-video"],
  ]);
  expect(listed.artifacts.find((a: any) => a.id === "topic").inputs).toEqual(["research"]);

  // Each Artifact carries a version digest that changes with its file.
  const before = listed.artifacts.find((a: any) => a.id === "topic").digest;
  expect(before).toMatch(/^[0-9a-f]{64}$/);
  await write(production.folder, "content/TOPIC.md", "# Topic, revised\n");
  await rm(join(production.folder, "renders", "final.mp4"));
  const after = await artifacts();
  expect(after.artifacts.find((a: any) => a.id === "topic").digest).not.toBe(before);
  expect(after.artifacts.map((a: any) => a.id)).not.toContain("video:final");
});

test("a folder opened without a Starting Point lists every declared Artifact it holds", async () => {
  const { dir } = await setup();
  const folder = join(dir, "from-claude-code");
  await write(folder, "content/ARTICLE.md", "# Article\n");
  await write(folder, "content/TOPIC.md", "# Topic\n");
  const opened = (await call(openRoute, "POST", "/api/productions/open", { folder })).body;
  const listed = (await call(artifactsRoute, "GET", `/api/productions/${opened.id}/artifacts`, undefined, { id: opened.id })).body;
  expect(listed.artifacts.map((a: any) => a.id)).toEqual(["topic", "article"]);
});

test("a text Artifact is read as Markdown and exported as a Markdown file, and nothing outside the folder is served", async () => {
  const { dir } = await setup();
  const production = (await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic: "Skills" })).body;
  await write(production.folder, "content/TOPIC.md", "# 话题\n\nSkills beat prompts.\n");
  await write(production.folder, "scenes/s01/index.html", "<script>alert(1)</script>");
  await writeFile(join(dir, "secret.txt"), "outside");
  const get = (path: string, query = "") =>
    fileRoute({
      params: { id: production.id, path },
      request: new Request(`http://127.0.0.1:4000/api/productions/${production.id}/files/${path}${query}`),
      url: new URL(`http://127.0.0.1:4000/api/productions/${production.id}/files/${path}${query}`),
    });

  const read = await get("content/TOPIC.md");
  expect(read.status).toBe(200);
  expect(read.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
  expect(read.headers.get("content-disposition")).toBeNull();
  expect(await read.text()).toBe("# 话题\n\nSkills beat prompts.\n");

  const exported = await get("content/TOPIC.md", "?download=1");
  expect(exported.headers.get("content-disposition")).toBe(`attachment; filename="TOPIC.md"; filename*=UTF-8''TOPIC.md`);
  expect(await exported.text()).toBe("# 话题\n\nSkills beat prompts.\n");

  // Agent-written HTML never runs as the app.
  const html = await get("scenes/s01/index.html");
  expect(html.headers.get("content-security-policy")).toContain("sandbox");

  for (const path of ["../../secret.txt", "content/../../secret.txt", "/etc/hosts", "content/MISSING.md"])
    expect((await get(path)).status).toBe(404);
});
