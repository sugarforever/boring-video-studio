import { Type } from "@sinclair/typebox";
import { mkdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { MANIFEST } from "$review";
import type { RuntimeTool } from "../mcp/tools";
import { AUDITION_MAX_CHARACTERS } from "./auditions";
import { readBriefSpeech, type BriefSpeech } from "./brief";
import { publicSpeechSettings } from "./settings";
import { providerVoices, synthesisFor } from "./synthesis";
import { isOneSentence } from "./text";
import { transcriptionFor } from "./transcription";

// The agent's speech tools (docs/adr/0006-speech-runs-through-app-tools.md):
// the backend picks the Speech Model and Voice the user chose (a Production's
// Brief first, else Settings › Speech), uses the Credential and writes inside
// the session's working folder. The agent sees no Credential and no Provider
// it could switch to.

/** Raised for anything the agent should read and act on, or tell the user. */
class ToolRefusal extends Error {}

const SETTINGS = "Settings › Speech";
const PRODUCTION_FILE = "production.json";
const WHAT_TO_SAY = "what-to-say";

const isFile = (path: string) => stat(path).then((info) => info.isFile(), () => false);

/** The Brief's Speech choices when the working folder is a Production. */
async function production(workspace: string): Promise<BriefSpeech | undefined> {
  return (await isFile(join(workspace, PRODUCTION_FILE))) ? readBriefSpeech(workspace) : undefined;
}

type Synthesis = { providerId: string; modelId: string; voiceId: string };

/**
 * The Synthesis choices the user made for this working folder: the
 * Production's Brief, then Settings › Speech. The first is the one to use.
 */
async function chosenSyntheses(workspace: string): Promise<Synthesis[]> {
  const settings = publicSpeechSettings();
  const offered = (c: Synthesis) =>
    settings.choices.synthesis.some((o) => o.providerId === c.providerId && o.models.some((m) => m.id === c.modelId));
  const brief = (await production(workspace))?.synthesis;
  if (brief && !offered(brief))
    throw new ToolRefusal(
      "The Provider of this Production's Voice is unavailable. Ask the user to choose another Voice for the Production in Boring Video Studio.",
    );
  const preference = settings.synthesis;
  if (!brief && !preference)
    throw new ToolRefusal(
      `No Synthesis Speech Model is chosen. Ask the user to choose a Synthesis Speech Model and Voice in ${SETTINGS}.`,
    );
  if (!brief && !preference!.available)
    throw new ToolRefusal(
      `The Provider of the chosen Synthesis Speech Model is unavailable. Ask the user to choose another in ${SETTINGS}.`,
    );
  const choices: Synthesis[] = [brief, preference?.available ? preference : undefined].flatMap((c) =>
    c?.voiceId ? [{ providerId: c.providerId, modelId: c.modelId, voiceId: c.voiceId }] : [],
  );
  if (!choices.length) throw new ToolRefusal(`No Voice is chosen. Ask the user to choose a Voice in ${SETTINGS}.`);
  return choices;
}

/** The Transcription choice: the Production's Brief, then Settings › Speech. */
async function chosenTranscription(workspace: string) {
  const settings = publicSpeechSettings();
  const brief = (await production(workspace))?.transcription;
  const choice = brief ?? settings.transcription;
  const offered = settings.choices.transcription.some(
    (o) => o.providerId === choice.providerId && o.models.some((m) => m.id === choice.modelId),
  );
  if (!offered)
    throw new ToolRefusal(
      `The Provider of the chosen Transcription Speech Model is unavailable. Ask the user to choose another in ${SETTINGS}.`,
    );
  return choice;
}

/**
 * Why full synthesis must wait in this working folder, if it must: a
 * Production's Narration is spoken only after the user passes What to Say
 * (the Gate is recorded in the Production's review manifest).
 */
async function waitingForApproval(workspace: string): Promise<string | undefined> {
  if (!(await isFile(join(workspace, PRODUCTION_FILE)))) return undefined;
  const manifest = await readFile(join(workspace, MANIFEST), "utf8")
    .then((text) => JSON.parse(text))
    .catch(() => undefined);
  if (manifest?.gates?.[WHAT_TO_SAY]) return undefined;
  return (
    "This Production's Narration is not approved yet. Full synthesis waits until the user passes What to Say " +
    "(approving the Narration in the Production's Review). Until then you may synthesize one sentence as an audition."
  );
}

/** A relative path, checked before it touches the disk. */
function relativePath(value: unknown, name: string, example: string): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    value.split("/").some((part) => part === ".." || part === "." || part === "")
  )
    throw new ToolRefusal(`${name} must be a path relative to the working folder, such as ${example}`);
  return value;
}

/**
 * A folder inside the working folder, created if needed. Each folder that
 * already exists is resolved first, so a symlink cannot lead outside.
 */
async function folderInside(workspace: string, folder: string, refuse: () => Error) {
  const root = await realpath(workspace);
  const target = join(root, folder);
  const inside = (path: string) => path === root || path.startsWith(root + sep);
  let existing = target;
  while (!(await stat(existing).then(() => true, () => false))) existing = dirname(existing);
  if (!inside(await realpath(existing))) throw refuse();
  await mkdir(target, { recursive: true });
  const real = await realpath(target);
  if (!inside(real)) throw refuse();
  return { root, folder: real };
}

/** An existing file inside the working folder (symlinks resolved). */
async function fileInside(workspace: string, value: unknown, name: string, example: string) {
  const path = relativePath(value, name, example);
  const root = await realpath(workspace);
  const real = await realpath(join(root, path)).catch(() => undefined);
  if (!real || !(real.startsWith(root + sep)) || !(await isFile(real)))
    throw new ToolRefusal(`${name} must be a file inside the working folder, such as ${example}`);
  return real;
}

const text = (value: unknown) => ({ output: [{ type: "text" as const, text: JSON.stringify(value) }] });
async function answer(work: () => Promise<unknown>) {
  try {
    return text(await work());
  } catch (error) {
    // Speech errors are already free of Credentials; anything else is not shown as is.
    const known = error instanceof ToolRefusal || (error as { code?: string })?.code?.startsWith?.("SPEECH_");
    const message = known && error instanceof Error ? error.message : "Speech failed unexpectedly; tell the user.";
    return { ...text({ error: message }), isError: true };
  }
}

export function createSpeechTools({ workspace }: { workspace: string }): RuntimeTool[] {
  return [
    {
      name: "list_voices",
      description:
        "List the Voices of the Synthesis Provider the user chose (this Production's, else Settings › Speech), " +
        "the Voice in use marked. Use it to tell the user what is available; the user chooses the Voice, not you.",
      parameters: Type.Object({
        language: Type.Optional(Type.String({ maxLength: 100, description: "Part of a language name, such as Chinese or English" })),
        kind: Type.Optional(Type.Union([Type.Literal("system"), Type.Literal("cloned"), Type.Literal("generated")])),
      }),
      replay: "safe",
      executionMode: "parallel",
      execute: (args) =>
        answer(async () => {
          const { language, kind } = args as { language?: string; kind?: string };
          const [synthesis] = await chosenSyntheses(workspace);
          const voices = await providerVoices(synthesis.providerId);
          return voices
            .filter((v) => (!kind || v.kind === kind) && (!language || v.language?.toLowerCase().includes(language.toLowerCase())))
            .map(({ id, name, language, description, kind }) => ({
              id,
              name,
              language,
              description,
              kind,
              ...(id === synthesis.voiceId ? { chosen: true } : {}),
            }));
        }),
    },
    {
      name: "synthesize_speech",
      description:
        "Read text aloud with the Speech Model and Voice the user chose, writing an MP3, sentence subtitles (.srt) " +
        "and a metadata file at `output` in the working folder. Pass the whole text: long text is split and joined " +
        "for you. In a Production, the whole Narration may be synthesized only after the user passes What to Say; " +
        "before that, only a one-sentence audition.",
      parameters: Type.Object({
        text: Type.String({ minLength: 1, maxLength: 200_000 }),
        output: Type.String({ minLength: 1, maxLength: 500, description: "Path relative to the working folder, such as voiceover/narration.mp3" }),
        voice: Type.Optional(Type.String({ maxLength: 200, description: "Only a Voice the user chose; leave out to use the one in use" })),
      }),
      replay: "unsafe",
      executionMode: "sequential",
      execute: (args) =>
        answer(async () => {
          const { text: spoken, output, voice } = args as { text: string; output: string; voice?: string };
          const choices = await chosenSyntheses(workspace);
          const synthesis = voice === undefined ? choices[0] : choices.find((c) => c.voiceId === voice);
          if (!synthesis)
            throw new ToolRefusal(
              `Use the Voice the user chose (${choices[0].voiceId}); only the user changes it, in Boring Video Studio.`,
            );
          const waiting = await waitingForApproval(workspace);
          if (waiting && !isOneSentence(spoken, AUDITION_MAX_CHARACTERS)) throw new ToolRefusal(waiting);
          const path = relativePath(output, "output", "voiceover/narration.mp3");
          const extension = extname(path).toLowerCase();
          if (extension && extension !== ".mp3") throw new ToolRefusal("output must be an .mp3 file (or a name without extension)");
          const target = await folderInside(
            workspace,
            dirname(path),
            () => new ToolRefusal("output must stay inside the working folder, such as voiceover/narration.mp3"),
          );
          const result = await synthesisFor(synthesis.providerId).synthesize({
            text: spoken,
            modelId: synthesis.modelId,
            voiceId: synthesis.voiceId,
            destination: target.folder,
            name: basename(path, extname(path)),
          });
          const shown = (file: string) => relative(target.root, file);
          return {
            audio: shown(result.audio),
            subtitles: shown(result.subtitles),
            metadata: shown(result.metadata),
            durationSeconds: Math.round(result.durationMs) / 1000,
            model: synthesis.modelId,
            voice: synthesis.voiceId,
          };
        }),
    },
    {
      name: "transcribe_audio",
      description:
        "Transcribe recorded speech with the Transcription Speech Model the user chose, writing record-narration's " +
        "transcript.raw.json (word and segment timings) and subtitles.raw.srt into the `output` folder of the " +
        "working folder. Use a new output folder for each transcript.",
      parameters: Type.Object({
        audio: Type.String({ minLength: 1, maxLength: 500, description: "Audio file relative to the working folder" }),
        output: Type.String({ minLength: 1, maxLength: 500, description: "Folder relative to the working folder, such as narration/transcript" }),
        language: Type.Optional(Type.String({ pattern: "^(auto|[a-z]{2,3})$", description: "ISO-639-1 code or auto; leave out to use the one the user chose" })),
      }),
      replay: "unsafe",
      executionMode: "sequential",
      execute: (args) =>
        answer(async () => {
          const { audio, output, language } = args as { audio: string; output: string; language?: string };
          const choice = await chosenTranscription(workspace);
          const source = await fileInside(workspace, audio, "audio", "narration/take.wav");
          const folder = relativePath(output, "output", "narration/transcript");
          const target = await folderInside(
            workspace,
            folder,
            () => new ToolRefusal("output must stay inside the working folder, such as narration/transcript"),
          );
          const result = await transcriptionFor(choice).transcribe({
            audio: source,
            output: target.folder,
            language: language ?? choice.language,
          });
          return {
            transcript: relative(target.root, result.transcript),
            subtitles: relative(target.root, result.subtitles),
            language: result.language,
            words: result.words,
            segments: result.segments,
            model: choice.modelId,
          };
        }),
    },
  ];
}
