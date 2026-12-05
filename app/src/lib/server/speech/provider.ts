import { loadProviders, providerKey } from "../settings";
import { speechModels, type SpeechCapability } from "./catalog";
import { speechUnavailable } from "./errors";

/**
 * The saved Provider for a speech request, with its Credential: it must still
 * exist, offer the Capability (and the Speech Model, when one is named), and
 * be connected.
 */
export function speechProvider(providerId: string, capability: SpeechCapability, modelId?: string) {
  const provider = loadProviders().providers.find((p) => p.id === providerId);
  if (!provider) throw speechUnavailable("This Provider no longer exists; choose another in Settings › Speech");
  const models = speechModels(provider.service, capability);
  if (!models.length) throw speechUnavailable(`${provider.name} does not offer ${capability === "synthesis" ? "Synthesis" : "Transcription"}`);
  if (modelId !== undefined && !models.some((m) => m.id === modelId))
    throw speechUnavailable(`${provider.name} does not offer ${modelId}`);
  const { key } = providerKey(provider);
  if (!key) throw speechUnavailable(`Connect ${provider.name} in Settings › Providers first`);
  return { provider, key };
}
