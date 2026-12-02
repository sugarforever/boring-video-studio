import { afterEach, expect, test, vi } from "vitest";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCutSessions, projectFolder, type CutRuntime } from "../src/lib/server/cut/sessions";
import { renderViews } from "../src/lib/server/cut/views";
import { GET as listRoute, POST as createRoute } from "../src/routes/api/cut/sessions/+server";
import { GET as detailRoute, POST as actRoute } from "../src/routes/api/cut/sessions/[id]/+server";
import { GET as fileRoute } from "../src/routes/api/cut/sessions/[id]/files/[...path]/+server";
import { GET as sourceRoute } from "../src/routes/api/cut/sessions/[id]/sources/[sourceId]/+server";
import { GET as runtimeRoute } from "../src/routes/cut-runtime/[file]/+server";

const fixture = join(import.meta.dirname, "fixtures", "cut-project");
const state = globalThis as typeof globalThis & { __cutSessions?: ReturnType<typeof openCutSessions> };
const cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  delete state.__cutSessions;
  vi.unstubAllEnvs();
});

// The agent is faked at the runtime edge: conversations are ids, messages are
// recorded. Everything the app does with the project folder is real.
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "cut-sessions-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
  const messages: { conversationId: string; requestId: string; content: string }[] = [];
  let next = 0;
  const runtime: CutRuntime = {
    async createConversation() {
      return { id: `conversation-${++next}` };
    },
    async submit(conversationId, requestId, content) {
      messages.push({ conversationId, requestId, content });
      return { id: requestId };
    },
  };
  const service = openCutSessions({ runtime });
  state.__cutSessions = service;
  cleanup.push(() => service.close());
  const footage = join(dir, "keynote.mp4");
  await writeFile(footage, Buffer.from("0123456789abcdef"));
  return { dir, service, messages, footage };
}

/** Put the fixture's built project where the agent would have written it. */
async function build(conversationId: string, change?: (data: any) => void) {
  const root = projectFolder(conversationId);
  await cp(fixture, root, { recursive: true });
  const data = JSON.parse(await readFile(join(root, "cut-project.json"), "utf8"));
  data.sources = [{ id: "src1", label: "Keynote", location: "unused" }];
  data.scenes[1].extracts[0].sourceId = "src1";
  change?.(data);
  await writeFile(join(root, "cut-project.json"), JSON.stringify(data));
  for (const [name, text] of Object.entries(renderViews(data))) await writeFile(join(root, name), text);
  return root;
}

const post = (body: unknown) =>
  new Request("http://127.0.0.1:4000/api/cut/sessions", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:4000" },
    body: JSON.stringify(body),
  });

test("starting a cut creates the project folder, a starter record and the intake message", async () => {
  const { service, messages, footage } = await setup();
  const detail = await service.create({
    brief: "Explain the scheduler from the keynote.\nKeep the speaker's words.",
    aspectRatio: "9:16",
    sources: [footage, "https://example.com/talk"],
    length: "90 seconds",
  });
  expect(detail.title).toBe("Explain the scheduler from the keynote.");
  expect(detail.sources).toEqual([
    { id: "src1", label: "keynote.mp4", location: footage, kind: "file" },
    { id: "src2", label: "https://example.com/talk", location: "https://example.com/talk", kind: "url" },
  ]);
  expect(detail.issues).toEqual([]);
  expect(detail.project).toMatchObject({ stage: "intake", format: { width: 1080, height: 1920, fps: 30 } });
  expect(detail.project?.sources.map((s) => s.id)).toEqual(["src1", "src2"]);
  expect(existsSync(join(projectFolder(detail.conversationId), "cut-project.json"))).toBe(true);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({ conversationId: detail.conversationId, requestId: `cut-intake-${detail.id}` });
  expect(messages[0].content).toMatch(/^\$video-cut /);
  expect(messages[0].content).toContain(`- [src1] ${footage}`);
  expect(messages[0].content).toContain("9:16 (1080×1920)");
  expect(messages[0].content).toContain("Target length: 90 seconds.");
});

test("sources must be existing absolute files or web links", async () => {
  const { service } = await setup();
  await expect(service.create({ brief: "" })).rejects.toMatchObject({ code: "CUT_INVALID" });
  await expect(service.create({ brief: "x", sources: ["movies/a.mp4"] })).rejects.toThrow("absolute file path");
  await expect(service.create({ brief: "x", sources: ["/no/such/file.mp4"] })).rejects.toThrow("Source file not found");
  await expect(service.create({ brief: "x", sources: ["https://user:pw@example.com"] })).rejects.toThrow("Not a usable link");
  expect(service.list()).toEqual([]);
});

test("a review is recorded against the scene version and handed to the agent", async () => {
  const { service, messages } = await setup();
  const created = await service.create({ brief: "Explain the scheduler" });
  const root = await build(created.conversationId);
  expect((await service.detail(created.id)).issues).toEqual([]);

  await expect(service.act(created.id, { op: "review", sceneId: "s02", decision: "revise", notes: " " })).rejects.toThrow("Say what should change");
  await expect(service.act(created.id, { op: "review", sceneId: "s09", decision: "approve" })).rejects.toMatchObject({ code: "CUT_NOT_READY" });

  let detail = await service.act(created.id, { op: "review", sceneId: "s01", decision: "approve" });
  detail = await service.act(created.id, { op: "review", sceneId: "s02", decision: "revise", notes: "Hold the chart longer at 00:03" });
  expect(detail.reviews).toMatchObject([
    { sceneId: "s01", decision: "approve", stale: false },
    { sceneId: "s02", decision: "revise", notes: "Hold the chart longer at 00:03", stale: false },
  ]);
  expect(messages.at(-2)!.content).toContain('Scene s01 "The problem": approved.');
  expect(messages.at(-1)!.content).toContain("Requested change: Hold the chart longer at 00:03");

  // The agent edits scene s01's file: the approval now applies to an older version.
  const scene = join(root, "compositions", "s01.html");
  await writeFile(scene, (await readFile(scene, "utf8")).replace("The problem</h1>", "The real problem</h1>"));
  detail = await service.detail(created.id);
  expect(detail.reviews.find((r) => r.sceneId === "s01")?.stale).toBe(true);
  expect(detail.reviews.find((r) => r.sceneId === "s02")?.stale).toBe(false);

  // The latest decision per scene wins.
  detail = await service.act(created.id, { op: "review", sceneId: "s01", decision: "approve" });
  expect(detail.reviews.find((r) => r.sceneId === "s01")).toMatchObject({ decision: "approve", stale: false });
});

test("export and continue are messages to the agent; records survive a restart", async () => {
  const { service, messages } = await setup();
  const created = await service.create({ brief: "Explain the scheduler" });
  await service.act(created.id, { op: "export", kind: "final" });
  await service.act(created.id, { op: "continue" });
  expect(messages.at(-2)!.content).toContain("Export a final cut");
  expect(messages.at(-1)!.content).toContain("Continue with the next incomplete stage");
  service.close();
  delete state.__cutSessions;
  const reopened = openCutSessions({ runtime: { createConversation: async () => ({ id: "x" }), submit: async () => ({}) } });
  cleanup.push(() => reopened.close());
  expect(reopened.list()).toEqual([expect.objectContaining({ id: created.id, conversationId: created.conversationId })]);
});

test("HTTP: create, list, detail and actions", async () => {
  const { footage } = await setup();
  const bad = await createRoute({ request: post({ brief: "x", sources: ["relative.mp4"] }) });
  expect(bad.status).toBe(400);
  expect((await bad.json()).error.message).toContain("absolute file path");
  const created = await createRoute({ request: post({ brief: "Explain it", sources: [footage] }) });
  expect(created.status).toBe(201);
  const { id } = await created.json();
  expect((await (await listRoute()).json()).map((s: { id: string }) => s.id)).toEqual([id]);
  expect((await detailRoute({ params: { id } })).status).toBe(200);
  expect((await detailRoute({ params: { id: "missing" } })).status).toBe(404);
  const unknown = await actRoute({ params: { id }, request: post({ op: "dance" }) });
  expect(unknown.status).toBe(400);
});

test("HTTP: project HTML is prepared for the sandboxed preview; other files stream with ranges", async () => {
  const { service } = await setup();
  const created = await service.create({ brief: "Explain it" });
  await build(created.conversationId);
  const url = new URL(`http://127.0.0.1:4000/api/cut/sessions/${created.id}/files/index.html`);
  const html = await fileRoute({ params: { id: created.id, path: "index.html" }, request: new Request(url), url });
  expect(html.status).toBe(200);
  expect(html.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
  const text = await html.text();
  expect(text).toContain("http://127.0.0.1:4000/cut-runtime/gsap.min.js");
  expect(text).toContain('"compositions/s01.html"');

  const sceneUrl = new URL(`http://127.0.0.1:4000/api/cut/sessions/${created.id}/files/cut-project.json`);
  const ranged = await fileRoute({
    params: { id: created.id, path: "cut-project.json" },
    request: new Request(sceneUrl, { headers: { range: "bytes=0-9" } }),
    url: sceneUrl,
  });
  expect(ranged.status).toBe(206);
  expect(ranged.headers.get("content-range")).toMatch(/^bytes 0-9\/\d+$/);
  expect(await ranged.text()).toBe('{"schema":');

  for (const path of ["../cut.sqlite", "compositions/../../cut.sqlite", "missing.png"]) {
    const response = await fileRoute({ params: { id: created.id, path }, request: new Request(sceneUrl), url: sceneUrl });
    expect(response.status).toBe(404);
  }
});

test("HTTP: only the user's own media sources are served", async () => {
  const { service, dir, footage } = await setup();
  const notes = join(dir, "notes.txt");
  await writeFile(notes, "private");
  const created = await service.create({ brief: "Explain it", sources: [footage, notes, "https://example.com/v"] });
  const request = new Request("http://127.0.0.1:4000/x", { headers: { range: "bytes=4-7" } });
  const media = await sourceRoute({ params: { id: created.id, sourceId: "src1" }, request });
  expect(media.status).toBe(206);
  expect(media.headers.get("content-type")).toBe("video/mp4");
  expect(await media.text()).toBe("4567");
  for (const sourceId of ["src2", "src3", "src9"])
    expect((await sourceRoute({ params: { id: created.id, sourceId }, request })).status).toBe(404);
});

test("the preview runtime and GSAP are served to the sandboxed preview", async () => {
  const runtime = runtimeRoute({ params: { file: "preview-runtime.js" } });
  expect(runtime.headers.get("access-control-allow-origin")).toBe("*");
  expect(await runtime.text()).toContain("export function install");
  expect(await runtimeRoute({ params: { file: "gsap.min.js" } }).text()).toContain("GSAP 3.15.0");
  expect(() => runtimeRoute({ params: { file: "../secrets" } })).toThrow();
});
