import { existsSync } from "node:fs";
import { homedir } from "node:os";
import type { AuthContext } from "@earendil-works/pi-ai";
import { createProvider, type Provider } from "@earendil-works/pi-ai/models";
import type { CredentialStore, Credential } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import type { createModels } from "@earendil-works/pi-ai/models";
import { nativeProvider, captureModel } from "../providers";
import { credentialState, credentialStore } from "../provider-credentials";
import { ApiError } from "../errors";
import type { ChatEndpointConfig } from "./session";

const NETWORK = /\b(fetch failed|ECONN\w*|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR\w*|network error)\b/i;

/**
 * A failure to reach the network, anywhere in an error's causes. pi-ai keeps a
 * failed token refresh's network error only as text ("…refresh error: fetch
 * failed"), so the message is read too; it is never shown.
 */
function unreachable(error: unknown): boolean {
  for (let e = error, depth = 0; e && typeof e === "object" && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const { name, code, message } = e as { name?: string; code?: string; message?: string };
    if (name === "TimeoutError" || name === "AbortError" || e instanceof TypeError) return true;
    if (typeof code === "string" && NETWORK.test(code)) return true;
    if (typeof message === "string" && NETWORK.test(message)) return true;
  }
  return false;
}

/**
 * Before a run, check the conversation's provider can sign in. A refusal names
 * the provider and what to do; it never carries the provider's own error text,
 * which may quote token material.
 */
export async function checkSignIn(models: ReturnType<typeof createModels>, endpoint: ChatEndpointConfig) {
  if (!endpoint.service || endpoint.service === "custom") return;
  let failure: unknown;
  try {
    if (await models.getAuth("chat", { signal: AbortSignal.timeout(30000) })) return;
  } catch (error) {
    failure = error;
  }
  const name = endpoint.name || endpoint.service;
  const required = (message: string) => new ApiError(401, "AUTH_REQUIRED", message);
  if (unreachable(failure))
    throw new ApiError(503, "AUTH_UNREACHABLE", `Couldn't reach ${name} to check the sign-in. Check your connection and try again.`);
  if (endpoint.authMode === "oauth") {
    const state = endpoint.credentialId ? credentialState(endpoint.credentialId) : "missing";
    if (state === "unreadable")
      throw required(`${name}'s saved sign-in can't be read (it was saved by an older version). Sign in again under Settings › Providers.`);
    if (state === "present")
      throw required(`${name}'s sign-in expired and couldn't be renewed. Sign in again under Settings › Providers.`);
    throw required(`${name} isn't signed in. Sign in under Settings › Providers, or pick another model.`);
  }
  if (endpoint.authMode === "api_key")
    throw required(`${name} has no API key. Add one under Settings › Providers, or pick another model.`);
  throw required(`${name} isn't connected. Check it under Settings › Providers, or pick another model.`);
}
export function runtimeCredentialStore(
  current: () => ChatEndpointConfig,
): CredentialStore {
  const delegate = () => {
    const p = current();
    return p.authMode === "oauth" && p.credentialId
      ? credentialStore(p.credentialId)
      : undefined;
  };
  return {
    async read(id, options) {
      const p = current();
      return (
        delegate()?.read(id, options) ??
        Promise.resolve(
          p.authMode === "ambient"
            ? undefined
            : ({
                type: "api_key",
                key:
                  p.apiKey ||
                  (p.service && p.service !== "custom" ? "" : "local"),
                env: p.credentialEnv,
              } as Credential),
        )
      );
    },
    async list() {
      return [];
    },
    async modify(id, fn, options) {
      const d = delegate();
      return d ? d.modify(id, fn, options) : fn(await this.read(id, options));
    },
    async delete(id, options) {
      await delegate()?.delete(id, options);
    },
  };
}
export function runtimeProvider(endpoint: ChatEndpointConfig): Provider {
  const service = endpoint.service ?? "custom";
  const model =
    endpoint.model ??
    captureModel(
      "custom",
      endpoint.modelId,
      endpoint.baseUrl,
      endpoint.protocol,
    );
  const native =
    service === "custom"
      ? createProvider({
          id: "custom",
          baseUrl: endpoint.baseUrl,
          auth: {
            apiKey: {
              name: "Endpoint key",
              async resolve({ credential }) {
                return { auth: { apiKey: credential?.key || "local" } };
              },
            },
          },
          models: [model],
          api: {
            "openai-completions": openAICompletionsApi(),
            "openai-responses": openAIResponsesApi(),
            "anthropic-messages": anthropicMessagesApi(),
            "google-generative-ai": googleGenerativeAIApi(),
          },
        })
      : nativeProvider(service);
  // Keep Pi's private model reference stable while dispatching with the real provider identity.
  return {
    ...native,
    id: "chat",
    baseUrl: endpoint.baseUrl || native.baseUrl,
    auth:
      endpoint.authMode === "oauth"
        ? { oauth: native.auth.oauth }
        : { apiKey: native.auth.apiKey },
    getModels: () => [{ ...model, provider: "chat" }],
    stream: (m, c, o) =>
      native.stream({ ...m, provider: native.id }, c, {
        ...o,
        env: { ...endpoint.credentialEnv, ...o?.env },
      } as typeof o),
    streamSimple: (m, c, o) =>
      native.streamSimple({ ...m, provider: native.id }, c, {
        ...o,
        env: { ...endpoint.credentialEnv, ...o?.env },
      } as typeof o),
  };
}

export function runtimeAuthContext(
  current: () => ChatEndpointConfig,
): AuthContext {
  return {
    async env(name) {
      const p = current();
      return (
        p.credentialEnv?.[name] ??
        (p.authMode === "ambient" || p.useAmbientCredentials
          ? process.env[name]
          : undefined)
      );
    },
    async fileExists(path) {
      return existsSync(path.replace(/^~/, homedir()));
    },
  };
}
