import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomic } from "../shared/atomic";
import { loadProviders } from "../settings";
import { publicSpeechSettings } from "./settings";

// A Production's Speech choices, recorded in its Brief (BRIEF.md) under
// "## Speech": the Voice and Synthesis Speech Model, where the Voice was
// chosen, and the Transcription Speech Model and language
// (.scratch/speech-models/issues/09-production-voice.md). The section is
// written in a fixed form so the app can read it back; the speech tools read
// it before Settings › Speech.

export type BriefSynthesis = {
  providerId: string;
  modelId: string;
  voiceId: string;
  /** Adopted from the Preference in Settings › Speech, or chosen for this Production. */
  chosenIn: "preference" | "production";
};
export type BriefTranscription = { providerId: string | null; modelId: string; language: string };
export type BriefSpeech = { synthesis: BriefSynthesis | null; transcription: BriefTranscription | null };

export const BRIEF_FILE = "BRIEF.md";
const HEADING = "## Speech";

/** The Speech Preference in Settings › Speech, as a new Production adopts it. */
export function preferenceSpeech(): BriefSpeech {
  const { synthesis, transcription } = publicSpeechSettings();
  return {
    synthesis:
      synthesis?.available && synthesis.voiceId
        ? { providerId: synthesis.providerId, modelId: synthesis.modelId, voiceId: synthesis.voiceId, chosenIn: "preference" }
        : null,
    transcription: transcription.available
      ? { providerId: transcription.providerId, modelId: transcription.modelId, language: transcription.language }
      : null,
  };
}

/** The Brief's Speech section as Markdown. */
export function speechSection(speech: BriefSpeech): string {
  const providers = loadProviders().providers;
  const named = (id: string) => {
    const name = providers.find((p) => p.id === id)?.name;
    return name ? ` (${name})` : "";
  };
  const lines = [HEADING, ""];
  const { synthesis, transcription } = speech;
  if (synthesis) {
    lines.push(
      `- Voice: \`${synthesis.voiceId}\``,
      `- Synthesis Speech Model: \`${synthesis.modelId}\` on Provider \`${synthesis.providerId}\`${named(synthesis.providerId)}`,
      `- Voice chosen in: ${synthesis.chosenIn === "production" ? "this Production" : "Settings › Speech (Preference)"}`,
    );
  } else lines.push("- Voice: not chosen yet; the Preference in Settings › Speech applies");
  if (transcription) {
    lines.push(
      transcription.providerId === null
        ? `- Transcription Speech Model: \`${transcription.modelId}\` on this computer (faster-whisper)`
        : `- Transcription Speech Model: \`${transcription.modelId}\` on Provider \`${transcription.providerId}\`${named(transcription.providerId)}`,
      `- Transcription language: \`${transcription.language}\``,
    );
  }
  lines.push("", "Boring Video Studio reads this section. Change the Voice in the app, not here.", "");
  return lines.join("\n");
}

/** The section's span in the Brief, from its heading to the next `## ` heading. */
function locate(text: string): [number, number] | undefined {
  const start = text.search(/^## Speech[ \t]*$/m);
  if (start < 0) return undefined;
  const next = text.slice(start + HEADING.length).search(/^## /m);
  return [start, next < 0 ? text.length : start + HEADING.length + next];
}

/** The Speech choices a Production's Brief records, or undefined when it records none. */
export async function readBriefSpeech(folder: string): Promise<BriefSpeech | undefined> {
  const text = await readFile(join(folder, BRIEF_FILE), "utf8").catch(() => undefined);
  const span = text === undefined ? undefined : locate(text);
  if (!text || !span) return undefined;
  const section = text.slice(...span);
  const voice = /^- Voice: `([^`]+)`/m.exec(section);
  const model = /^- Synthesis Speech Model: `([^`]+)` on Provider `([^`]+)`/m.exec(section);
  const transcription = /^- Transcription Speech Model: `([^`]+)` (?:on Provider `([^`]+)`|on this computer)/m.exec(section);
  const language = /^- Transcription language: `([^`]+)`/m.exec(section);
  return {
    synthesis:
      voice && model
        ? {
            providerId: model[2],
            modelId: model[1],
            voiceId: voice[1],
            chosenIn: /^- Voice chosen in: this Production/m.test(section) ? "production" : "preference",
          }
        : null,
    transcription: transcription
      ? { providerId: transcription[2] ?? null, modelId: transcription[1], language: language?.[1] ?? "auto" }
      : null,
  };
}

/** Record Speech choices in the Brief, replacing its Speech section or adding one at the end. */
export async function writeBriefSpeech(folder: string, speech: BriefSpeech): Promise<void> {
  const path = join(folder, BRIEF_FILE);
  const text = await readFile(path, "utf8").catch(() => "");
  const section = speechSection(speech);
  const span = locate(text);
  const next = span
    ? `${text.slice(0, span[0])}${section}${text.slice(span[1]).replace(/^\n+/, "\n")}`
    : `${text.replace(/\n*$/, text ? "\n\n" : "")}${section}`;
  await writeAtomic(path, next);
}
