import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publicSettings, resolveChatEndpoint, saveSettings } from "../src/lib/server/settings";
import { authStatus } from "../src/lib/server/provider-auth";

// A Provider with no saved Credential uses its conventional environment
// variable; a saved one wins (.scratch/speech-models/issues/02-environment-fallback.md).

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});
async function directory() {
  const dir = await mkdtemp(join(tmpdir(), "credential-sources-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("MINIMAX_API_KEY", "");
  return dir;
}
function minimax(extra: Record<string, unknown> = {}) {
  const model = (publicSettings() as any).catalog.find((p: any) => p.id === "minimax").models[0].id;
  return { id: "mm", name: "MiniMax", service: "minimax", authMode: "api_key", modelId: model, ...extra };
}
const shown = (id: string) => (publicSettings() as any).providers.find((p: any) => p.id === id);

test("without a saved key a Provider uses its conventional environment variable, naming it but never its value", async () => {
  await directory();
  vi.stubEnv("MINIMAX_API_KEY", "env-minimax-secret");
  const p = minimax();
  saveSettings({ providers: [p], defaultProviderId: "mm" });
  expect(resolveChatEndpoint({ providerId: "mm", modelId: p.modelId }).apiKey).toBe("env-minimax-secret");
  expect(shown("mm")).toMatchObject({
    hasApiKey: true,
    credentialSource: "environment",
    credentialVariable: "MINIMAX_API_KEY",
  });
  expect(authStatus("mm").connected).toBe(true);
  expect(JSON.stringify(publicSettings())).not.toContain("env-minimax-secret");
  expect(JSON.stringify(authStatus("mm"))).not.toContain("env-minimax-secret");
});

test("a saved key wins over the environment, and removing it falls back again", async () => {
  await directory();
  vi.stubEnv("MINIMAX_API_KEY", "env-minimax-secret");
  const p = minimax({ apiKey: "saved-minimax-secret" });
  saveSettings({ providers: [p], defaultProviderId: "mm" });
  expect(resolveChatEndpoint({ providerId: "mm", modelId: p.modelId }).apiKey).toBe("saved-minimax-secret");
  expect(shown("mm")).toMatchObject({ credentialSource: "saved" });
  expect(shown("mm").credentialVariable).toBeUndefined();
  saveSettings({ providers: [{ ...p, apiKey: "" }], defaultProviderId: "mm" });
  expect(resolveChatEndpoint({ providerId: "mm", modelId: p.modelId }).apiKey).toBe("env-minimax-secret");
  expect(shown("mm")).toMatchObject({ credentialSource: "environment" });
});

test("with neither a saved key nor the variable the Provider has no Credential", async () => {
  await directory();
  saveSettings({ providers: [minimax()], defaultProviderId: "mm" });
  expect(shown("mm")).toMatchObject({ hasApiKey: false, credentialSource: "none" });
  expect(authStatus("mm").connected).toBe(false);
});

test("a custom endpoint never borrows a vendor's environment variable", async () => {
  await directory();
  vi.stubEnv("OPENAI_API_KEY", "env-openai-secret");
  saveSettings({
    providers: [{ id: "c", name: "Custom", service: "custom", authMode: "api_key", baseUrl: "https://api.openai.com/v1", modelId: "m" }],
    defaultProviderId: "c",
  });
  expect(resolveChatEndpoint({ providerId: "c", modelId: "m" }).apiKey).toBe("");
  expect(shown("c")).toMatchObject({ credentialSource: "none" });
});
