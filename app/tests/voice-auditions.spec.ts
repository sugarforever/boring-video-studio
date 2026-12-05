import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { minimaxFixture } from "./fixtures/minimax-server";
import { publicSettings, saveSettings } from "../src/lib/server/settings";
import { GET as voicesRoute } from "../src/routes/api/settings/speech/voices/+server";
import { POST as auditionRoute } from "../src/routes/api/settings/speech/auditions/+server";
import { GET as auditionAudio } from "../src/routes/api/settings/speech/auditions/[id]/+server";

// The Voice picker's endpoints: the Voice list and Auditions
// (.scratch/speech-models/issues/06-voice-picker-with-audition.md).

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "voice-auditions-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
  const server = await minimaxFixture();
  cleanup.push(() => server.close());
  vi.stubEnv("BORING_VIDEO_MINIMAX_BASE_URL", server.baseUrl);
  const chat = (service: string) => (publicSettings() as any).catalog.find((p: any) => p.id === service).models[0].id;
  saveSettings({
    providers: [
      { id: "mm", name: "MiniMax", service: "minimax", authMode: "api_key", modelId: chat("minimax"), apiKey: "k" },
      { id: "a", name: "Claude", service: "anthropic", authMode: "api_key", modelId: chat("anthropic"), apiKey: "k" },
    ],
    defaultProviderId: "mm",
  });
  return server;
}
const voices = (query: string) => voicesRoute({ url: new URL(`http://localhost/api/settings/speech/voices?${query}`) });
const audition = (body: unknown) =>
  auditionRoute({
    request: new Request("http://localhost/api/settings/speech/auditions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
const sample = { providerId: "mm", modelId: "speech-2.8-hd", voiceId: "male-qn-qingse", text: "你好，这是一段试听。" };

test("listing a Provider's Voices never synthesizes", async () => {
  const server = await setup();
  const response = await voices("providerId=mm");
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.voices.map((v: any) => [v.id, v.kind])).toEqual([
    ["my-clone", "cloned"],
    ["ttv-voice-2026", "generated"],
    ["Chinese (Mandarin)_Reliable_Executive", "system"],
    ["male-qn-qingse", "system"],
  ]);
  await voices("providerId=mm");
  await voices("providerId=mm&refresh=1");
  expect(server.requests.map((r) => r.path)).toEqual(["/v1/get_voice", "/v1/get_voice"]);
  expect((await voices("providerId=a")).status).toBe(409);
  expect((await voices("")).status).toBe(400);
});

test("pressing Audition twice on the same Voice and text calls the vendor once", async () => {
  const server = await setup();
  const first = await (await audition(sample)).json();
  const second = await (await audition(sample)).json();
  expect(first).toMatchObject({ cached: false, url: `/api/settings/speech/auditions/${first.id}` });
  expect(second).toEqual({ ...first, cached: true });
  expect(server.requests.filter((r) => r.path === "/v1/t2a_v2")).toHaveLength(1);
  const audio = await auditionAudio({
    params: { id: first.id },
    request: new Request(`http://localhost${first.url}`),
  });
  expect(audio.headers.get("content-type")).toBe("audio/mpeg");
  expect(await audio.text()).toBe("[你好，这是一段试听。]");

  // Another Voice, Speech Model or text is another Audition.
  await audition({ ...sample, voiceId: "my-clone" });
  await audition({ ...sample, modelId: "speech-2.8-turbo" });
  await audition({ ...sample, text: "Another sentence." });
  expect(server.requests.filter((r) => r.path === "/v1/t2a_v2")).toHaveLength(4);
});

test("an Audition is one short sentence from a Synthesis Provider", async () => {
  const server = await setup();
  expect((await audition({ ...sample, text: "x".repeat(301) })).status).toBe(400);
  expect((await audition({ ...sample, text: "  " })).status).toBe(400);
  expect((await audition({ ...sample, providerId: "a" })).status).toBe(409);
  expect(server.requests).toEqual([]);
  const missing = await auditionAudio({
    params: { id: "../secret-key" },
    request: new Request("http://localhost/x"),
  });
  expect(missing.status).toBe(404);
});
