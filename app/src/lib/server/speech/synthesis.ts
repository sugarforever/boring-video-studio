import { createHash } from "node:crypto";
import { ApiError } from "../errors";
import { loadProviders, providerCapabilities, providerKey } from "../settings";
import { speechModels } from "./catalog";
import { minimaxSynthesis, synthesisBaseUrl } from "./minimax";
import type { Synthesis, Voice } from "./voices";

// The Synthesis adapter for a saved Provider, with its Credential, and its
// Voices cached until refreshed (.scratch/speech-models/spec.md, Solution 3).

const unavailable = (message: string) => new ApiError(409, "SPEECH_UNAVAILABLE", message);

function resolve(providerId: string) {
  const provider = loadProviders().providers.find((p) => p.id === providerId);
  if (!provider) throw unavailable("This Provider no longer exists; choose another in Settings › Speech");
  if (!providerCapabilities(provider).includes("synthesis") || !speechModels(provider.service, "synthesis").length)
    throw unavailable(`${provider.name} does not offer Synthesis`);
  const { key } = providerKey(provider);
  if (!key) throw unavailable(`Connect ${provider.name} in Settings › Providers first`);
  // Tests and the UI suite point every MiniMax Provider at a fixture server.
  const baseUrl = process.env.BORING_VIDEO_MINIMAX_BASE_URL || synthesisBaseUrl(provider.service!);
  return { baseUrl, apiKey: key };
}

/** The Synthesis adapter for a saved Provider with the Synthesis Capability. */
export function synthesisFor(providerId: string): Synthesis {
  return minimaxSynthesis({ providerId, ...resolve(providerId) });
}

// One entry per Provider; a changed Credential or endpoint lists again.
const voiceCache = new Map<string, { fingerprint: string; voices: Promise<Voice[]> }>();

/** A Provider's Voices, listed once and kept until `refresh`. */
export async function providerVoices(providerId: string, { refresh = false } = {}): Promise<Voice[]> {
  const endpoint = resolve(providerId);
  const fingerprint = createHash("sha256").update(`${endpoint.baseUrl}\n${endpoint.apiKey}`).digest("hex");
  const cached = voiceCache.get(providerId);
  if (!refresh && cached?.fingerprint === fingerprint) return cached.voices;
  const voices = minimaxSynthesis({ providerId, ...endpoint }).listVoices();
  const entry = { fingerprint, voices };
  voiceCache.set(providerId, entry);
  // A failed listing is not kept: the next request tries again.
  voices.catch(() => {
    if (voiceCache.get(providerId) === entry) voiceCache.delete(providerId);
  });
  return voices;
}
