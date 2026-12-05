import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProductions, type ProductionRuntime } from "../src/lib/server/productions/productions";
import { POST as createRoute } from "../src/routes/api/productions/+server";
import { PUT as setFolderRoute } from "../src/routes/api/productions/folder/+server";
import { GET as voiceRoute, POST as chooseRoute } from "../src/routes/api/productions/[id]/voice/+server";
import { saveSpeechSettings } from "../src/lib/server/speech/settings";
import { publicSettings, saveSettings } from "../src/lib/server/settings";

// A Production's Voice, recorded in its Brief: adopted from the Preference at
// the start, kept when the Preference changes, chosen for the Production
// (.scratch/speech-models/issues/09-production-voice.md).

const state = globalThis as typeof globalThis & { __productions?: ReturnType<typeof openProductions> };
const cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  delete state.__productions;
  vi.unstubAllEnvs();
});

async function call(handler: (event: any) => Promise<Response> | Response, method: string, path: string, body?: unknown, params = {}) {
  const request = new Request(`http://127.0.0.1:4000${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:4000" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await handler({ request, params, url: new URL(request.url) });
  return { status: response.status, body: await response.json() };
}

const preference = (voiceId: string) =>
  saveSpeechSettings({
    synthesis: { providerId: "mm", modelId: "speech-2.8-hd", voiceId },
    transcription: { providerId: "g", modelId: "whisper-large-v3-turbo", language: "zh" },
  });

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "production-voice-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", join(dir, "data"));
  vi.stubEnv("BORING_VIDEO_SKILLS_DIR", join(import.meta.dirname, "..", "..", "skills", "boring-video"));
  const chat = (service: string) => (publicSettings() as any).catalog.find((p: any) => p.id === service).models[0].id;
  saveSettings({
    providers: [
      { id: "mm", name: "MiniMax", service: "minimax", authMode: "api_key", modelId: chat("minimax"), apiKey: "mm-secret" },
      { id: "g", name: "Groq", service: "groq", authMode: "api_key", modelId: chat("groq"), apiKey: "groq-secret" },
    ],
    defaultProviderId: "mm",
  });
  const runtime: ProductionRuntime = {
    createConversation: async () => ({ id: "conversation-1" }),
    submit: async (_id, requestId) => ({ id: requestId }),
  };
  state.__productions = openProductions({ runtime });
  cleanup.push(() => state.__productions?.close());
  await call(setFolderRoute, "PUT", "/api/productions/folder", { folder: join(dir, "Productions") });
}

async function start(topic: string) {
  const created = await call(createRoute, "POST", "/api/productions", { startingPoint: "topic", topic });
  expect(created.status).toBe(201);
  return created.body as { id: string; folder: string };
}

const voice = (id: string) => call(voiceRoute, "GET", `/api/productions/${id}/voice`, undefined, { id });
const choose = (id: string, body: unknown) => call(chooseRoute, "POST", `/api/productions/${id}/voice`, body, { id });

test("a new Production records the Preference in its Brief and keeps it when the Preference changes", async () => {
  await setup();
  preference("male-qn-qingse");
  const production = await start("Why tides happen");

  const brief = await readFile(join(production.folder, "BRIEF.md"), "utf8");
  expect(brief).toContain("Why tides happen");
  expect(brief).toContain(
    [
      "## Speech",
      "",
      "- Voice: `male-qn-qingse`",
      "- Synthesis Speech Model: `speech-2.8-hd` on Provider `mm` (MiniMax)",
      "- Voice chosen in: Settings › Speech (Preference)",
      "- Transcription Speech Model: `whisper-large-v3-turbo` on Provider `g` (Groq)",
      "- Transcription language: `zh`",
    ].join("\n"),
  );

  preference("Chinese (Mandarin)_Reliable_Executive");
  const { status, body } = await voice(production.id);
  expect(status).toBe(200);
  expect(body.synthesis).toEqual({
    providerId: "mm",
    modelId: "speech-2.8-hd",
    voiceId: "male-qn-qingse",
    chosenIn: "preference",
    available: true,
  });
  expect(body.preference.voiceId).toBe("Chinese (Mandarin)_Reliable_Executive");
  expect(body.sample).toBe("");

  // A Production started now adopts the new Preference.
  const later = await start("Why the sky is blue");
  expect((await voice(later.id)).body.synthesis.voiceId).toBe("Chinese (Mandarin)_Reliable_Executive");
});

test("choosing a Voice for a Production writes it to the Brief as this Production's", async () => {
  await setup();
  preference("male-qn-qingse");
  const production = await start("Why tides happen");
  await writeFile(
    join(production.folder, "NARRATION.md"),
    "---\ntitle: Tides\n---\n\n## B01 — The pull\n\n<!-- beat note -->\n\nThe **Moon** pulls the sea toward it. Twice a day, the tide turns.\n",
  );

  const chosen = await choose(production.id, { providerId: "mm", modelId: "speech-2.6-turbo", voiceId: "my-clone" });
  expect(chosen.status).toBe(200);
  expect(chosen.body.synthesis).toMatchObject({ voiceId: "my-clone", modelId: "speech-2.6-turbo", chosenIn: "production" });
  expect(chosen.body.sample).toBe("The Moon pulls the sea toward it.");

  const brief = await readFile(join(production.folder, "BRIEF.md"), "utf8");
  expect(brief.match(/^## Speech$/gm)).toHaveLength(1);
  expect(brief).toContain("- Voice: `my-clone`\n- Synthesis Speech Model: `speech-2.6-turbo` on Provider `mm` (MiniMax)\n- Voice chosen in: this Production");
  // The Transcription choice stays as recorded.
  expect(brief).toContain("- Transcription Speech Model: `whisper-large-v3-turbo` on Provider `g` (Groq)");

  // Back to the Preference.
  const back = await choose(production.id, { usePreference: true });
  expect(back.body.synthesis).toMatchObject({ voiceId: "male-qn-qingse", chosenIn: "preference" });
});

test("a Voice from a Speech Model no Provider offers is refused", async () => {
  await setup();
  const production = await start("Why tides happen");
  // No Preference chosen: the Brief says so.
  expect(await readFile(join(production.folder, "BRIEF.md"), "utf8")).toContain(
    "- Voice: not chosen yet; the Preference in Settings › Speech applies",
  );
  expect((await voice(production.id)).body.synthesis).toBeNull();

  for (const body of [
    { providerId: "g", modelId: "whisper-large-v3", voiceId: "x" },
    { providerId: "mm", modelId: "speech-9", voiceId: "x" },
    { providerId: "mm", modelId: "speech-2.8-hd", voiceId: "bad`voice" },
    { usePreference: true },
  ]) {
    const refused = await choose(production.id, body);
    expect(refused.status).toBe(400);
  }
  expect(await readFile(join(production.folder, "BRIEF.md"), "utf8")).not.toContain("this Production");
});
