import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ApiError } from "$lib/server/errors";
import { preferenceSpeech, readBriefSpeech, writeBriefSpeech, type BriefSynthesis } from "$lib/server/speech/brief";
import { offers, parseSynthesis, publicSpeechSettings } from "$lib/server/speech/settings";
import { sentenceEnds } from "$lib/server/speech/text";
import { AUDITION_MAX_CHARACTERS } from "$lib/server/speech/auditions";
import type { Declaration } from "./artifacts";

// A Production's Voice: the one its Brief records, adopted from the Preference
// at the start or chosen for this Production
// (.scratch/speech-models/issues/09-production-voice.md).

const invalid = (message: string) => new ApiError(400, "PRODUCTION_INVALID", message);

/** The first spoken sentence of the Narration, to audition Voices with; empty before there is one. */
async function firstNarrationSentence(folder: string, declaration: Declaration): Promise<string> {
  const path = declaration.artifacts.find((a) => a.id === "narration")?.path;
  const text = path ? await readFile(join(folder, path), "utf8").catch(() => "") : "";
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/<!--[\s\S]*?-->/g, "");
  const paragraph = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !p.startsWith("#") && !p.startsWith("|") && !p.startsWith("```"));
  if (!paragraph) return "";
  const plain = paragraph
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const end = sentenceEnds(plain)[0] ?? plain.length;
  return plain.slice(0, Math.min(end, AUDITION_MAX_CHARACTERS)).trim();
}

/** The Voice the Production uses, whether its Provider still offers it, and what the picker needs. */
export async function productionVoice(folder: string, declaration: Declaration) {
  const settings = publicSpeechSettings();
  const recorded = (await readBriefSpeech(folder))?.synthesis ?? null;
  return {
    /** The Voice the Brief records; none when it records none (then the Preference applies). */
    synthesis: recorded
      ? { ...recorded, available: offers(settings.choices.synthesis, recorded.providerId, recorded.modelId) }
      : null,
    preference: settings.synthesis,
    choices: settings.choices.synthesis,
    sample: await firstNarrationSentence(folder, declaration),
  };
}

/** Record a Voice for this Production, or adopt the Preference again, in its Brief. */
export async function chooseProductionVoice(folder: string, declaration: Declaration, input: unknown) {
  const body = (input ?? {}) as Record<string, unknown>;
  let synthesis: BriefSynthesis;
  if (body.usePreference === true) {
    const preference = preferenceSpeech().synthesis;
    if (!preference) throw invalid("Choose a Voice in Settings › Speech first");
    synthesis = preference;
  } else {
    const chosen = parseSynthesis(body);
    if (!chosen?.voiceId) throw invalid("Choose a Voice from a Synthesis Speech Model one of your Providers offers");
    synthesis = { ...chosen, chosenIn: "production" };
  }
  const current = await readBriefSpeech(folder);
  await writeBriefSpeech(folder, {
    synthesis,
    transcription: current?.transcription ?? preferenceSpeech().transcription,
  });
  return productionVoice(folder, declaration);
}
