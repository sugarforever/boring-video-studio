import { appDatabase, loadProviders, providerKey } from "../settings";
import {
  LOCAL_TRANSCRIPTION_NAME,
  localTranscriptionModels,
  speechModels,
  type SpeechCapability,
  type SpeechModel,
} from "./catalog";
import { speechInvalid as invalid } from "./errors";

// The default Synthesis and Transcription Speech Models, a Preference kept in
// the settings table (.scratch/speech-models/spec.md, Solution 4). A default
// whose Provider is gone stays saved and shows as unavailable: the user
// decides what replaces it.

export type SynthesisDefault = { providerId: string; modelId: string; voiceId: string };
/** `providerId: null` is faster-whisper on this computer. */
export type TranscriptionDefault = { providerId: string | null; modelId: string; language: string };
type Saved = { synthesis: SynthesisDefault | null; transcription: TranscriptionDefault };

export type SpeechChoice = {
  providerId: string | null;
  providerName: string;
  connected: boolean;
  models: SpeechModel[];
};

const LOCAL_DEFAULT: TranscriptionDefault = { providerId: null, modelId: "small", language: "auto" };

function choices(capability: SpeechCapability): SpeechChoice[] {
  const offered = loadProviders()
    .providers.map((p) => ({
      providerId: p.id as string | null,
      providerName: p.name,
      connected: providerKey(p).source !== "none",
      models: speechModels(p.service, capability),
    }))
    .filter((choice) => choice.models.length);
  return capability === "transcription"
    ? [{ providerId: null, providerName: LOCAL_TRANSCRIPTION_NAME, connected: true, models: localTranscriptionModels }, ...offered]
    : offered;
}

/** Whether one of the choices is this Provider's Speech Model. */
export const offers = (list: SpeechChoice[], providerId: unknown, modelId: unknown) =>
  list.some((c) => c.providerId === providerId && c.models.some((m) => m.id === modelId));

function load(): Saved {
  const db = appDatabase();
  try {
    const row = db.prepare("SELECT value FROM settings WHERE kind='speech'").get() as
      | { value: string }
      | undefined;
    const saved = row ? (JSON.parse(row.value) as Partial<Saved>) : {};
    return { synthesis: saved.synthesis ?? null, transcription: saved.transcription ?? LOCAL_DEFAULT };
  } finally {
    db.close();
  }
}

/** The saved defaults, each marked available when the user's Providers still offer it. */
export function publicSpeechSettings() {
  const saved = load();
  const synthesis = choices("synthesis");
  const transcription = choices("transcription");
  return {
    synthesis: saved.synthesis
      ? { ...saved.synthesis, available: offers(synthesis, saved.synthesis.providerId, saved.synthesis.modelId) }
      : null,
    transcription: {
      ...saved.transcription,
      available: offers(transcription, saved.transcription.providerId, saved.transcription.modelId),
    },
    choices: { synthesis, transcription },
  };
}

const isText = (value: unknown, max = 200): value is string =>
  typeof value === "string" && value.length <= max;

/** A Synthesis Speech Model and Voice, checked against what the user's Providers offer. */
export function parseSynthesis(value: unknown): SynthesisDefault | null {
  if (value === null) return null;
  const v = value as Record<string, unknown>;
  // A Voice id is recorded in a Production's Brief between backticks.
  if (!v || typeof v !== "object" || !isText(v.voiceId) || v.voiceId.includes("`") || !offers(choices("synthesis"), v.providerId, v.modelId))
    throw invalid("Choose a Synthesis Speech Model one of your Providers offers");
  return { providerId: v.providerId as string, modelId: v.modelId as string, voiceId: v.voiceId.trim() };
}

function parseTranscription(value: unknown): TranscriptionDefault {
  const v = value as Record<string, unknown>;
  if (
    !v ||
    typeof v !== "object" ||
    typeof v.language !== "string" ||
    !(v.language === "auto" || /^[a-z]{2}$/.test(v.language)) ||
    !offers(choices("transcription"), v.providerId ?? null, v.modelId)
  )
    throw invalid("Choose a Transcription Speech Model one of your Providers offers, and auto or a two-letter language");
  return { providerId: (v.providerId as string | null) ?? null, modelId: v.modelId as string, language: v.language };
}

/** Save the defaults the input names; a default it leaves out is kept. */
export function saveSpeechSettings(input: unknown) {
  if (!input || typeof input !== "object") throw invalid("Invalid speech settings");
  const body = input as Record<string, unknown>;
  const next = load();
  if ("synthesis" in body) next.synthesis = parseSynthesis(body.synthesis);
  if ("transcription" in body) next.transcription = parseTranscription(body.transcription);
  const db = appDatabase();
  try {
    db.prepare("INSERT OR REPLACE INTO settings VALUES ('speech',?)").run(JSON.stringify(next));
  } finally {
    db.close();
  }
  return publicSpeechSettings();
}
