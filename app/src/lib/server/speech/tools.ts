import { Type } from "@sinclair/typebox";
import { mkdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { MANIFEST } from "$review";
import type { RuntimeTool } from "../mcp/tools";
import { AUDITION_MAX_CHARACTERS } from "./auditions";
import { publicSpeechSettings } from "./settings";
import { providerVoices, synthesisFor } from "./synthesis";
import { isOneSentence } from "./text";

// The agent's speech tools (docs/adr/0006-speech-runs-through-app-tools.md):
// the backend picks the Speech Model and Voice the user chose, uses the
// Credential and writes inside the session's working folder. The agent sees
// no Credential and no Provider it could switch to.

/** Raised for anything the agent should read and act on, or tell the user. */
class ToolRefusal extends Error {}

const SETTINGS = "Settings › Speech";
const PRODUCTION_FILE = "production.json";
const WHAT_TO_SAY = "what-to-say";

/** The user's Synthesis choice, or why there is none. */
function chosenSynthesis() {
  const synthesis = publicSpeechSettings().synthesis;
  if (!synthesis)
    throw new ToolRefusal(
      `No Synthesis Speech Model is chosen. Ask the user to choose a Synthesis Speech Model and Voice in ${SETTINGS}.`,
    );
  if (!synthesis.available)
    throw new ToolRefusal(
      `The Provider of the chosen Synthesis Speech Model is unavailable. Ask the user to choose another in ${SETTINGS}.`,
    );
  return synthesis;
}

/**
 * Why full synthesis must wait in this working folder, if it must: a
 * Production's Narration is spoken only after the user passes What to Say
 * (the Gate is recorded in the Production's review manifest).
 */
async function waitingForApproval(workspace: string): Promise<string | undefined> {
  const isProduction = await stat(join(workspace, PRODUCTION_FILE)).then(
    (info) => info.isFile(),
    () => false,
  );
  if (!isProduction) return undefined;
  const manifest = await readFile(join(workspace, MANIFEST), "utf8")
    .then((text) => JSON.parse(text))
    .catch(() => undefined);
  if (manifest?.gates?.[WHAT_TO_SAY]) return undefined;
  return (
    "This Production's Narration is not approved yet. Full synthesis waits until the user passes What to Say " +
    "(approving the Narration in the Production's Review). Until then you may synthesize one sentence as an audition."
  );
}

/** The folder and file name for `output`, created inside the working folder; anything else is refused. */
async function destination(workspace: string, output: unknown) {
  const refuse = () =>
    new ToolRefusal("output must be a file path relative to the working folder, such as voiceover/narration.mp3");
  if (
    typeof output !== "string" ||
    !output ||
    output.startsWith("/") ||
    output.includes("\\") ||
    output.includes("\0") ||
    output.split("/").some((part) => part === ".." || part === "." || part === "")
  )
    throw refuse();
  const extension = extname(output).toLowerCase();
  if (extension && extension !== ".mp3") throw new ToolRefusal("output must be an .mp3 file (or a name without extension)");
  const name = basename(output, extname(output));
  const root = await realpath(workspace);
  const folder = join(root, dirname(output));
  // Check each folder that already exists before creating the rest: a symlink
  // must not lead the result outside the working folder.
  const inside = (path: string) => path === root || path.startsWith(root + sep);
  let existing = folder;
  while (!(await stat(existing).then(() => true, () => false))) existing = dirname(existing);
  if (!inside(await realpath(existing))) throw refuse();
  await mkdir(folder, { recursive: true });
  const real = await realpath(folder);
  if (!inside(real)) throw refuse();
  return { root, folder: real, name };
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
        `List the Voices of the Synthesis Provider the user chose in ${SETTINGS}, the user's chosen Voice marked. ` +
        "Use it to tell the user what is available; the user chooses the Voice in Settings, not you.",
      parameters: Type.Object({
        language: Type.Optional(Type.String({ maxLength: 100, description: "Part of a language name, such as Chinese or English" })),
        kind: Type.Optional(Type.Union([Type.Literal("system"), Type.Literal("cloned"), Type.Literal("generated")])),
      }),
      replay: "safe",
      executionMode: "parallel",
      execute: (args) =>
        answer(async () => {
          const { language, kind } = args as { language?: string; kind?: string };
          const synthesis = chosenSynthesis();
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
        voice: Type.Optional(Type.String({ maxLength: 200, description: "Only the Voice the user chose; leave out to use it" })),
      }),
      replay: "unsafe",
      executionMode: "sequential",
      execute: (args) =>
        answer(async () => {
          const { text: spoken, output, voice } = args as { text: string; output: string; voice?: string };
          const synthesis = chosenSynthesis();
          if (!synthesis.voiceId)
            throw new ToolRefusal(`No Voice is chosen. Ask the user to choose a Voice in ${SETTINGS}.`);
          if (voice !== undefined && voice !== synthesis.voiceId)
            throw new ToolRefusal(
              `Use the Voice the user chose (${synthesis.voiceId}); only the user changes it, in ${SETTINGS}.`,
            );
          const waiting = await waitingForApproval(workspace);
          if (waiting && !isOneSentence(spoken, AUDITION_MAX_CHARACTERS)) throw new ToolRefusal(waiting);
          const target = await destination(workspace, output);
          const result = await synthesisFor(synthesis.providerId).synthesize({
            text: spoken,
            modelId: synthesis.modelId,
            voiceId: synthesis.voiceId,
            destination: target.folder,
            name: target.name,
          });
          const shown = (path: string) => relative(target.root, path);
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
  ];
}
