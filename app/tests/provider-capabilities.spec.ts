import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publicSettings, resolveChatEndpoint, saveSettings } from "../src/lib/server/settings";

// A Provider is one account with one Credential and one or more Capabilities
// (.scratch/speech-models/issues/03-provider-capabilities.md).

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});
async function directory() {
  const dir = await mkdtemp(join(tmpdir(), "provider-capabilities-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
}
const catalog = () => (publicSettings() as any).catalog as any[];
const shown = (id: string) => (publicSettings() as any).providers.find((p: any) => p.id === id);
const custom = (extra: Record<string, unknown> = {}) => ({
  id: "c",
  name: "Custom",
  service: "custom",
  authMode: "api_key",
  baseUrl: "https://speech.test/v1",
  modelId: "m",
  ...extra,
});
const local = { id: "local", name: "Local", service: "custom", authMode: "none", baseUrl: "http://127.0.0.1:11434/v1", modelId: "llm" };

test("the catalog declares each built-in Provider's Capabilities", async () => {
  await directory();
  const of = (id: string) => catalog().find((p) => p.id === id).capabilities;
  expect(of("minimax")).toEqual(["chat", "synthesis"]);
  expect(of("minimax-cn")).toEqual(["chat", "synthesis"]);
  expect(of("groq")).toEqual(["chat", "transcription"]);
  expect(of("anthropic")).toEqual(["chat"]);
});

test("a built-in Provider has its catalog's Capabilities, whatever is submitted", async () => {
  await directory();
  const model = catalog().find((p) => p.id === "groq").models[0].id;
  saveSettings({
    providers: [{ id: "g", name: "Groq", service: "groq", authMode: "api_key", modelId: model, capabilities: ["synthesis"] }],
    defaultProviderId: "g",
  });
  expect(shown("g").capabilities).toEqual(["chat", "transcription"]);
});

test("a custom Provider keeps the Capabilities the user ticked, chat by default", async () => {
  await directory();
  saveSettings({ providers: [local, custom()], defaultProviderId: "local" });
  expect(shown("c").capabilities).toEqual(["chat"]);
  saveSettings({ providers: [local, custom({ capabilities: ["transcription", "chat"] })], defaultProviderId: "local" });
  expect(shown("c").capabilities).toEqual(["chat", "transcription"]);
  for (const capabilities of [[], ["vision"], "chat", ["chat", "chat"]])
    expect(() => saveSettings({ providers: [local, custom({ capabilities })], defaultProviderId: "local" })).toThrow();
});

test("two Providers of one vendor keep their own Credentials", async () => {
  await directory();
  const model = catalog().find((p) => p.id === "minimax").models[0].id;
  const mm = (id: string, apiKey: string) => ({ id, name: id, service: "minimax", authMode: "api_key", modelId: model, apiKey });
  saveSettings({ providers: [mm("personal", "personal-key"), mm("work", "work-key")], defaultProviderId: "personal" });
  expect(resolveChatEndpoint({ providerId: "personal", modelId: model }).apiKey).toBe("personal-key");
  expect(resolveChatEndpoint({ providerId: "work", modelId: model }).apiKey).toBe("work-key");
});

test("a Provider without chat is neither the default nor used for a conversation", async () => {
  await directory();
  const speechOnly = custom({ capabilities: ["transcription"] });
  expect(() => saveSettings({ providers: [local, speechOnly], defaultProviderId: "c" })).toThrow();
  saveSettings({ providers: [local, speechOnly], defaultProviderId: "local" });
  expect(() => resolveChatEndpoint({ providerId: "c", modelId: "m" })).toThrow(/chat/i);
});
