import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publicSettings, saveSettings } from "../src/lib/server/settings";
import { GET, POST } from "../src/routes/api/settings/speech/+server";

// The speech settings HTTP API: the default Synthesis and Transcription Speech
// Models, and the choices the user's Providers offer
// (.scratch/speech-models/issues/04-speech-catalog-and-settings.md).

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});
async function directory() {
  const dir = await mkdtemp(join(tmpdir(), "speech-settings-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
}
const read = async () => (await GET()).json();
const save = (body: unknown) =>
  POST({
    request: new Request("http://localhost/api/settings/speech", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
const chatModel = (service: string) =>
  (publicSettings() as any).catalog.find((p: any) => p.id === service).models[0].id;
const builtin = (id: string, service: string) => ({
  id,
  name: id,
  service,
  authMode: "api_key",
  modelId: chatModel(service),
  apiKey: `${id}-key`,
});
const local = { id: "local", name: "Local", service: "custom", authMode: "none", baseUrl: "http://127.0.0.1:11434/v1", modelId: "llm" };

test("with no Provider offering Synthesis there is nothing to choose and no default", async () => {
  await directory();
  saveSettings({ providers: [local], defaultProviderId: "local" });
  const speech = await read();
  expect(speech.choices.synthesis).toEqual([]);
  expect(speech.synthesis).toBeNull();
});

test("local faster-whisper is always offered for Transcription and is the default", async () => {
  await directory();
  const speech = await read();
  expect(speech.choices.transcription).toEqual([
    expect.objectContaining({
      providerId: null,
      models: [
        expect.objectContaining({ id: "small", wordTimings: true }),
        expect.objectContaining({ id: "medium", wordTimings: true }),
        expect.objectContaining({ id: "large-v3", wordTimings: true }),
      ],
    }),
  ]);
  expect(speech.transcription).toEqual({ providerId: null, modelId: "small", language: "auto", available: true });
});

test("each Provider offers its catalog's Speech Models for the Capabilities it has", async () => {
  await directory();
  saveSettings({
    providers: [builtin("mm", "minimax"), builtin("mm-cn", "minimax-cn"), builtin("g", "groq"), builtin("a", "anthropic")],
    defaultProviderId: "mm",
  });
  const speech = await read();
  const ids = (choice: any) => choice.models.map((m: any) => m.id);
  expect(speech.choices.synthesis.map((c: any) => [c.providerId, c.providerName])).toEqual([
    ["mm", "mm"],
    ["mm-cn", "mm-cn"],
  ]);
  expect(ids(speech.choices.synthesis[0])).toEqual([
    "speech-2.8-hd",
    "speech-2.8-turbo",
    "speech-2.6-hd",
    "speech-2.6-turbo",
    "speech-02-hd",
    "speech-02-turbo",
  ]);
  expect(speech.choices.transcription.map((c: any) => c.providerId)).toEqual([null, "g"]);
  expect(ids(speech.choices.transcription[1])).toEqual(["whisper-large-v3", "whisper-large-v3-turbo"]);
  for (const choice of speech.choices.transcription)
    for (const model of choice.models) expect(model.wordTimings).toBe(true);
});

test("saved defaults are returned, and survive a restart", async () => {
  await directory();
  saveSettings({ providers: [builtin("mm", "minimax"), builtin("g", "groq")], defaultProviderId: "mm" });
  const response = await save({
    synthesis: { providerId: "mm", modelId: "speech-2.8-turbo", voiceId: "female-shaonv" },
    transcription: { providerId: "g", modelId: "whisper-large-v3-turbo", language: "zh" },
  });
  expect(response.status).toBe(200);
  const expected = {
    synthesis: { providerId: "mm", modelId: "speech-2.8-turbo", voiceId: "female-shaonv", available: true },
    transcription: { providerId: "g", modelId: "whisper-large-v3-turbo", language: "zh", available: true },
  };
  expect(await response.json()).toMatchObject(expected);
  vi.resetModules();
  const restarted = await import("../src/routes/api/settings/speech/+server");
  expect(await (await restarted.GET()).json()).toMatchObject(expected);
});

test("a choice the user's Providers do not offer is refused", async () => {
  await directory();
  saveSettings({ providers: [local, builtin("mm", "minimax"), builtin("a", "anthropic")], defaultProviderId: "mm" });
  for (const body of [
    { synthesis: { providerId: "mm", modelId: "whisper-large-v3", voiceId: "v" } },
    { synthesis: { providerId: "a", modelId: "speech-2.8-hd", voiceId: "v" } },
    { synthesis: { providerId: "gone", modelId: "speech-2.8-hd", voiceId: "v" } },
    { synthesis: { providerId: "mm", modelId: "speech-2.8-hd", voiceId: 7 } },
    { transcription: { providerId: "mm", modelId: "small", language: "auto" } },
    { transcription: { providerId: null, modelId: "tiny", language: "auto" } },
    { transcription: { providerId: null, modelId: "small", language: "english" } },
    { transcription: null },
  ]) {
    const response = await save(body);
    expect(response.status, JSON.stringify(body)).toBe(400);
  }
  expect((await read()).synthesis).toBeNull();
});

test("a default whose Provider is removed shows as unavailable instead of switching", async () => {
  await directory();
  saveSettings({ providers: [local, builtin("mm", "minimax"), builtin("g", "groq")], defaultProviderId: "local" });
  await save({
    synthesis: { providerId: "mm", modelId: "speech-2.8-hd", voiceId: "v" },
    transcription: { providerId: "g", modelId: "whisper-large-v3", language: "auto" },
  });
  saveSettings({ providers: [local], defaultProviderId: "local" });
  expect(await read()).toMatchObject({
    synthesis: { providerId: "mm", modelId: "speech-2.8-hd", voiceId: "v", available: false },
    transcription: { providerId: "g", modelId: "whisper-large-v3", language: "auto", available: false },
  });
  // Clearing the Synthesis default is allowed; the Transcription one always stays set.
  expect((await save({ synthesis: null })).status).toBe(200);
  expect((await read()).synthesis).toBeNull();
});
