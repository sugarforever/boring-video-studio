import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai/models";
import { credentialStore } from "../src/lib/server/provider-credentials";
import { appDatabase } from "../src/lib/server/settings";
import { captureModel } from "../src/lib/server/providers";
import { checkSignIn, runtimeAuthContext, runtimeCredentialStore, runtimeProvider } from "../src/lib/server/runtime/provider";
import { api } from "../src/lib/server/api";
import { ApiError } from "../src/lib/server/errors";
import type { ChatEndpointConfig } from "../src/lib/server/runtime/session";

// Before a run, the send checks the conversation's provider can sign in. When it
// cannot, the refusal names the provider and the one thing to do about it.

let dir = "";
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const jwt = `e30.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acct" } })).toString("base64url")}.signature`;

async function codex(credential?: "valid" | "expired" | "unreadable") {
  dir = await mkdtemp(join(tmpdir(), "sign-in-"));
  vi.stubEnv("DATA_DIR", dir);
  const endpoint = {
    id: "codex",
    name: "OpenAI Codex",
    service: "openai-codex",
    authMode: "oauth",
    credentialId: "slot",
    baseUrl: "",
    apiKey: "",
    modelId: "gpt-6.1-sol",
    model: captureModel("openai-codex", "gpt-6.1-sol", "", undefined),
  } as ChatEndpointConfig;
  if (credential)
    await credentialStore("slot").modify("openai-codex", async () => ({
      type: "oauth",
      access: jwt,
      refresh: "refresh",
      expires: credential === "expired" ? 0 : Date.now() + 3_600_000,
    }));
  if (credential === "unreadable") {
    // A row from before Credentials were sealed: present, but it opens to nothing.
    const db = appDatabase();
    db.prepare("UPDATE provider_credentials SET value=? WHERE slot=?").run(
      JSON.stringify({ type: "oauth", access: jwt, refresh: "refresh", expires: Date.now() + 3_600_000 }),
      "slot",
    );
    db.close();
  }
  return check(endpoint);
}

function check(endpoint: ChatEndpointConfig) {
  const models = createModels({
    credentials: runtimeCredentialStore(() => endpoint),
    authContext: runtimeAuthContext(() => endpoint),
  });
  models.setProvider(runtimeProvider(endpoint));
  return checkSignIn(models, endpoint);
}

test("a provider that can sign in passes", async () => {
  await expect(codex("valid")).resolves.toBeUndefined();
});

test("a provider never signed in says so, by name", async () => {
  await expect(codex()).rejects.toMatchObject({
    code: "AUTH_REQUIRED",
    message: "OpenAI Codex isn't signed in. Sign in under Settings › Providers, or pick another model.",
  });
});

test("a saved sign-in the app cannot read asks to sign in again", async () => {
  await expect(codex("unreadable")).rejects.toMatchObject({
    code: "AUTH_REQUIRED",
    message: "OpenAI Codex's saved sign-in can't be read (it was saved by an older version). Sign in again under Settings › Providers.",
  });
});

test("an expired sign-in the provider refuses to renew asks to sign in again", async () => {
  vi.stubGlobal("fetch", async () => new Response("private-refresh upstream rejection", { status: 401 }));
  const refused = codex("expired");
  await expect(refused).rejects.toMatchObject({
    code: "AUTH_REQUIRED",
    message: "OpenAI Codex's sign-in expired and couldn't be renewed. Sign in again under Settings › Providers.",
  });
  await expect(refused).rejects.not.toThrow(/private/);
});

test("a renewal that cannot reach the provider is not reported as signed out", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("fetch failed");
  });
  await expect(codex("expired")).rejects.toMatchObject({
    code: "AUTH_UNREACHABLE",
    message: "Couldn't reach OpenAI Codex to check the sign-in. Check your connection and try again.",
  });
});

test("an API key provider without a key says it has no key", async () => {
  dir = await mkdtemp(join(tmpdir(), "sign-in-"));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("OPENAI_API_KEY", "");
  const endpoint = {
    id: "openai",
    name: "OpenAI",
    service: "openai",
    authMode: "api_key",
    baseUrl: "",
    apiKey: "",
    modelId: "gpt-6.1-sol",
    model: captureModel("openai", "gpt-6.1-sol", "", undefined),
  } as ChatEndpointConfig;
  await expect(check(endpoint)).rejects.toMatchObject({
    code: "AUTH_REQUIRED",
    message: "OpenAI has no API key. Add one under Settings › Providers, or pick another model.",
  });
});

test("the API shows the sign-in message it was given", async () => {
  for (const [status, code] of [[401, "AUTH_REQUIRED"], [503, "AUTH_UNREACHABLE"]] as const) {
    const response = await api(async () => {
      throw new ApiError(status, code, "OpenAI Codex isn't signed in.");
    });
    expect(response.status).toBe(status);
    expect((await response.json()).error).toEqual({ code, message: "OpenAI Codex isn't signed in." });
  }
});
