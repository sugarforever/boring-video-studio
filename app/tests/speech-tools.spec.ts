import { afterEach, expect, test, vi } from "vitest";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { minimaxFixture } from "./fixtures/minimax-server";
import { createSessionManager } from "../src/lib/server/runtime/manager";
import { createSpeechTools } from "../src/lib/server/speech/tools";
import { saveSpeechSettings } from "../src/lib/server/speech/settings";
import { publicSettings, saveSettings } from "../src/lib/server/settings";

// list_voices and synthesize_speech, invoked by an agent in a session against
// the MiniMax fixture (.scratch/speech-models/issues/07-synthesis-tools.md).

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});
const KEY = "minimax-tool-secret";

async function temporary(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A MiniMax Provider, optionally chosen for Synthesis in Settings › Speech. */
async function setup({ chosen = true } = {}) {
  vi.stubEnv("DATA_DIR", await temporary("speech-tools-data-"));
  const minimax = await minimaxFixture();
  cleanup.push(() => minimax.close());
  vi.stubEnv("BORING_VIDEO_MINIMAX_BASE_URL", minimax.baseUrl);
  const model = (publicSettings() as any).catalog.find((p: any) => p.id === "minimax").models[0].id;
  saveSettings({
    providers: [{ id: "mm", name: "MiniMax", service: "minimax", authMode: "api_key", modelId: model, apiKey: KEY }],
    defaultProviderId: "mm",
  });
  if (chosen)
    saveSpeechSettings({ synthesis: { providerId: "mm", modelId: "speech-2.8-hd", voiceId: "male-qn-qingse" } });
  return minimax;
}

/** Run an agent that makes each scripted tool call in turn; returns what each tool answered. */
async function agent(calls: [string, object][], workingFolder?: string) {
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    const call = calls[requests.length - 1];
    const delta = call
      ? { role: "assistant", tool_calls: [{ index: 0, id: `call-${requests.length}`, type: "function", function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }
      : { role: "assistant", content: "Done" };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const [value, reason] of [[delta, null], [{}, call ? "tool_calls" : "stop"]])
      res.write(`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", choices: [{ index: 0, delta: value, finish_reason: reason }] })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });
  const directory = await temporary("speech-tools-sessions-");
  const manager = createSessionManager({
    directory,
    endpoint: { baseUrl: `http://127.0.0.1:${(server.address() as any).port}/v1`, apiKey: "chat", modelId: "fixture" },
    loadMcpConfigs: () => [],
    createTools: (_config, session) => createSpeechTools({ workspace: session.workspace }),
  });
  cleanup.push(() => manager.close());
  const { id } = await manager.createConversation({
    modelId: "fixture",
    knowledgeBaseIds: [],
    mcpServerIds: [],
    ...(workingFolder ? { workingFolder } : {}),
  });
  const session = await manager.getSession(id);
  await session.submit("speech", "Speak");
  await expect.poll(async () => (await session.snapshot()).status, { timeout: 10_000 }).toBe("idle");
  const answers = requests
    .at(-1)
    .messages.filter((m: any) => m.role === "tool")
    .map((m: any) => JSON.parse(typeof m.content === "string" ? m.content : m.content.map((p: any) => p.text).join("")));
  return { answers, requests, workspace: workingFolder ?? join(directory, "workspaces", id) };
}

test("with no Synthesis choice, the tools say what the user must set in Settings › Speech", async () => {
  await setup({ chosen: false });
  const { answers } = await agent([
    ["list_voices", {}],
    ["synthesize_speech", { text: "Hello.", output: "hello.mp3" }],
  ]);
  for (const answer of answers) expect(answer.error).toMatch(/Settings › Speech/);
});

test("in a plain conversation the agent lists Voices and synthesizes the whole text in its workspace, never seeing a Credential", async () => {
  const minimax = await setup();
  const { answers, requests, workspace } = await agent([
    ["list_voices", { kind: "system" }],
    ["synthesize_speech", { text: "Hello there. General Kenobi!", output: "voiceover/narration.mp3" }],
  ]);
  expect(answers[0]).toEqual([
    {
      id: "Chinese (Mandarin)_Reliable_Executive",
      name: "Steady Executive",
      language: "Chinese (Mandarin)",
      description: "A steady and reliable male executive voice.",
      kind: "system",
    },
    { id: "male-qn-qingse", name: "青涩青年音色", language: null, description: "", kind: "system", chosen: true },
  ]);
  expect(answers[1]).toEqual({
    audio: "voiceover/narration.mp3",
    subtitles: "voiceover/narration.srt",
    metadata: "voiceover/narration.json",
    durationSeconds: 2.8,
    model: "speech-2.8-hd",
    voice: "male-qn-qingse",
  });
  expect(await readFile(join(workspace, "voiceover/narration.mp3"), "utf8")).toBe("[Hello there. General Kenobi!]");
  expect(minimax.requests.at(-1)!.body).toMatchObject({ model: "speech-2.8-hd", voice_setting: { voice_id: "male-qn-qingse" } });
  expect(JSON.stringify(requests)).not.toContain(KEY);
});

test("output outside the working folder, including through a symlink, is refused", async () => {
  const minimax = await setup();
  const folder = await temporary("speech-tools-folder-");
  const outside = await temporary("speech-tools-outside-");
  await symlink(outside, join(folder, "link"));
  const outputs = ["../escape.mp3", "/tmp/escape.mp3", "link/escape.mp3", "link/deeper/escape.mp3", "voice.wav", "a/./b.mp3"];
  const { answers } = await agent(
    outputs.map((output) => ["synthesize_speech", { text: "Hello.", output }]),
    folder,
  );
  expect(answers).toHaveLength(outputs.length);
  for (const answer of answers) expect(answer.error).toMatch(/output/);
  expect(minimax.requests.filter((r) => r.path === "/v1/t2a_v2")).toEqual([]);
  expect(await readdir(outside)).toEqual([]);
});

test("in a Production, only an audition is spoken until What to Say has passed", async () => {
  const minimax = await setup();
  const folder = await temporary("speech-tools-production-");
  await writeFile(join(folder, "production.json"), JSON.stringify({ id: "p", startingPoint: "topic" }));
  const narration = "First sentence. Second sentence.";
  const before = await agent(
    [
      ["synthesize_speech", { text: narration, output: "voiceover/full.mp3" }],
      ["synthesize_speech", { text: "只是试听一句。", output: "voiceover/audition.mp3" }],
    ],
    folder,
  );
  expect(before.answers[0].error).toMatch(/What to Say/);
  expect(before.answers[0].error).toMatch(/audition/);
  expect(before.answers[1]).toMatchObject({ audio: "voiceover/audition.mp3" });
  expect(minimax.requests.filter((r) => r.path === "/v1/t2a_v2").map((r) => r.body.text)).toEqual(["只是试听一句。"]);

  await mkdir(join(folder, "review"), { recursive: true });
  await writeFile(
    join(folder, "review/manifest.json"),
    JSON.stringify({ schema: "boring-video/review@1", approvals: {}, gates: { "what-to-say": { passedAt: "2026-12-05T00:00:00.000Z" } } }),
  );
  const after = await agent([["synthesize_speech", { text: narration, output: "voiceover/full.mp3" }]], folder);
  expect(after.answers[0]).toMatchObject({ audio: "voiceover/full.mp3", durationSeconds: 3.2 });
});

test("only the Voice the user chose may be named", async () => {
  await setup();
  const { answers } = await agent([
    ["synthesize_speech", { text: "Hello.", output: "a.mp3", voice: "my-clone" }],
    ["synthesize_speech", { text: "Hello.", output: "b.mp3", voice: "male-qn-qingse" }],
  ]);
  expect(answers[0].error).toMatch(/male-qn-qingse/);
  expect(answers[1]).toMatchObject({ audio: "b.mp3", voice: "male-qn-qingse" });
});
