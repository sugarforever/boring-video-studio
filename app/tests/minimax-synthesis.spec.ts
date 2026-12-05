import { afterEach, expect, test, vi } from "vitest";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { minimaxFixture } from "./fixtures/minimax-server";
import { minimaxSynthesis, synthesisBaseUrl } from "../src/lib/server/speech/minimax";
import { providerVoices, synthesisFor } from "../src/lib/server/speech/synthesis";
import { publicSettings, saveSettings } from "../src/lib/server/settings";

// The Synthesis interface and its MiniMax adapter, against a fixture standing
// in for MiniMax (.scratch/speech-models/issues/05-minimax-synthesis-adapter.md).

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});
async function fixture() {
  const server = await minimaxFixture();
  cleanup.push(() => server.close());
  return server;
}
async function directory() {
  const dir = await mkdtemp(join(tmpdir(), "minimax-synthesis-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const KEY = "minimax-secret-key";

test("Voice listing maps every Voice type, the account's own first", async () => {
  const server = await fixture();
  const voices = await minimaxSynthesis({ providerId: "mm", baseUrl: server.baseUrl, apiKey: KEY }).listVoices();
  expect(server.requests).toEqual([
    { path: "/v1/get_voice", authorization: `Bearer ${KEY}`, body: { voice_type: "all" } },
  ]);
  expect(voices).toEqual([
    {
      provider: "mm",
      id: "my-clone",
      name: "my-clone",
      language: null,
      description: "Cloned from my recording.",
      kind: "cloned",
      extra: { created_time: "2026-11-02" },
    },
    { provider: "mm", id: "ttv-voice-2026", name: "ttv-voice-2026", language: null, description: "", kind: "generated", extra: { created_time: "2026-11-03" } },
    {
      provider: "mm",
      id: "Chinese (Mandarin)_Reliable_Executive",
      name: "Steady Executive",
      language: "Chinese (Mandarin)",
      description: "A steady and reliable male executive voice.",
      kind: "system",
      extra: { created_time: "1970-01-01" },
    },
    { provider: "mm", id: "male-qn-qingse", name: "青涩青年音色", language: null, description: "", kind: "system", extra: {} },
  ]);
});

test("one request's text comes back as audio and an SRT built from MiniMax's timings", async () => {
  const server = await fixture();
  const dir = await directory();
  const result = await minimaxSynthesis({ providerId: "mm", baseUrl: server.baseUrl, apiKey: KEY }).synthesize({
    text: "Hello there. General Kenobi!",
    modelId: "speech-2.8-hd",
    voiceId: "male-qn-qingse",
    destination: dir,
    name: "narration",
  });
  expect(server.requests[0].body).toMatchObject({
    model: "speech-2.8-hd",
    text: "Hello there. General Kenobi!",
    stream: false,
    voice_setting: { voice_id: "male-qn-qingse" },
    subtitle_enable: true,
    subtitle_type: "sentence",
  });
  expect(result).toMatchObject({
    audio: join(dir, "narration.mp3"),
    subtitles: join(dir, "narration.srt"),
    durationMs: 2800,
    parts: 1,
  });
  expect(await readFile(result.audio, "utf8")).toBe("[Hello there. General Kenobi!]");
  expect(await readFile(result.subtitles, "utf8")).toBe(
    "1\n00:00:00,000 --> 00:00:01,200\nHello there.\n\n2\n00:00:01,200 --> 00:00:02,800\nGeneral Kenobi!\n\n",
  );
});

test("a long text is split at paragraph and sentence boundaries, and joins into one audio and one SRT", async () => {
  const server = await fixture();
  const dir = await directory();
  const adapter = minimaxSynthesis({ providerId: "mm", baseUrl: server.baseUrl, apiKey: KEY, maxCharacters: 20 });
  const result = await adapter.synthesize({
    text: "One two. Three four.\n\nFive six seven.",
    modelId: "speech-2.8-hd",
    voiceId: "v",
    destination: dir,
    name: "narration",
  });
  expect(server.requests.map((r) => r.body.text)).toEqual(["One two. Three four.", "Five six seven."]);
  expect(result).toMatchObject({ durationMs: 3500, parts: 2 });
  expect(await readFile(result.audio, "utf8")).toBe("[One two. Three four.][Five six seven.]");
  expect(await readFile(result.subtitles, "utf8")).toBe(
    [
      "1\n00:00:00,000 --> 00:00:00,800\nOne two.\n",
      "2\n00:00:00,800 --> 00:00:02,000\nThree four.\n",
      "3\n00:00:02,000 --> 00:00:03,500\nFive six seven.\n",
      "",
    ].join("\n"),
  );

  server.requests.length = 0;
  await adapter.synthesize({
    text: "Alpha beta gamma. Delta epsilon zeta. Eta.",
    modelId: "speech-2.8-hd",
    voiceId: "v",
    destination: dir,
    name: "sentences",
  });
  expect(server.requests.map((r) => r.body.text)).toEqual(["Alpha beta gamma.", "Delta epsilon zeta.", "Eta."]);
});

test("synthesis writes only inside the destination it is given", async () => {
  const server = await fixture();
  const root = await directory();
  const destination = join(root, "out");
  await mkdir(destination);
  const adapter = minimaxSynthesis({ providerId: "mm", baseUrl: server.baseUrl, apiKey: KEY });
  const request = { text: "Hi.", modelId: "speech-2.8-hd", voiceId: "v", destination };
  for (const name of ["../escape", "a/b", "", ".hidden", "x".repeat(200)])
    await expect(adapter.synthesize({ ...request, name })).rejects.toThrow(/name/i);
  expect(server.requests).toEqual([]);
  await adapter.synthesize({ ...request, name: "take-1" });
  expect((await readdir(destination)).sort()).toEqual(["take-1.json", "take-1.mp3", "take-1.srt"]);
  expect(await readdir(root)).toEqual(["out"]);
  // An existing result is never overwritten.
  await expect(adapter.synthesize({ ...request, name: "take-1" })).rejects.toThrow(/exists/i);
});

test("errors carry MiniMax's status code and message, never the Credential", async () => {
  const server = await fixture();
  const dir = await directory();
  const adapter = minimaxSynthesis({ providerId: "mm", baseUrl: server.baseUrl, apiKey: KEY });
  server.failNext(1004, `invalid api key ${KEY}`);
  const failure = await adapter.listVoices().catch((e) => e);
  expect(failure.message).toContain("1004");
  expect(failure.message).toContain("invalid api key");
  expect(failure.message).not.toContain(KEY);
  server.failNext(1002, "rate limit", 429);
  const limited = await adapter
    .synthesize({ text: "Hi.", modelId: "speech-2.8-hd", voiceId: "v", destination: dir, name: "n" })
    .catch((e) => e);
  expect(limited.message).toMatch(/429|1002/);
  expect(await readdir(dir)).toEqual([]);
});

test("each MiniMax Provider uses its own region's API", () => {
  expect(synthesisBaseUrl("minimax")).toBe("https://api.minimax.io");
  expect(synthesisBaseUrl("minimax-cn")).toBe("https://api.minimaxi.com");
});

test("a Provider's Voices are cached until refreshed, and only Synthesis Providers have any", async () => {
  const server = await fixture();
  vi.stubEnv("DATA_DIR", await directory());
  vi.stubEnv("BORING_VIDEO_MINIMAX_BASE_URL", server.baseUrl);
  const chat = (service: string) => (publicSettings() as any).catalog.find((p: any) => p.id === service).models[0].id;
  saveSettings({
    providers: [
      { id: "mm", name: "MiniMax", service: "minimax", authMode: "api_key", modelId: chat("minimax"), apiKey: KEY },
      { id: "a", name: "Claude", service: "anthropic", authMode: "api_key", modelId: chat("anthropic"), apiKey: "k" },
    ],
    defaultProviderId: "mm",
  });
  const first = await providerVoices("mm");
  expect(first).toHaveLength(4);
  await providerVoices("mm");
  expect(server.requests).toHaveLength(1);
  await providerVoices("mm", { refresh: true });
  expect(server.requests).toHaveLength(2);
  expect(server.requests[1].authorization).toBe(`Bearer ${KEY}`);
  await expect(providerVoices("a")).rejects.toThrow(/Synthesis/);
  await expect(providerVoices("missing")).rejects.toThrow();
  expect(synthesisFor("mm")).toBeDefined();
});
