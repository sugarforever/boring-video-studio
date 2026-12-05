import { execFile } from "node:child_process";
import { access, mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { basename, extname, join, resolve } from "node:path";
import { ApiError } from "../errors";
import { loadProviders, providerCapabilities, providerKey } from "../settings";
import { localTranscription as localModels, speechModels } from "./catalog";

// Transcription: recorded speech to a transcript with word timings, written in
// record-narration's shape whichever Speech Model ran
// (skills/boring-video/record-narration/scripts/process_audio.py, `transcribe`).

export type TranscriptWord = { start: number; end: number; word: string; probability?: number };
export type TranscriptSegment = { id: number; start: number; end: number; text: string };
/** `transcript.raw.json` as record-narration writes and reads it. */
export type Transcript = {
  audio: string;
  language: string;
  model: string;
  words: TranscriptWord[];
  segments: TranscriptSegment[];
  segmentation: "asr-original";
};
export type TranscriptionRequest = {
  /** The audio file to transcribe. */
  audio: string;
  /** The folder `transcript.raw.json` and `subtitles.raw.srt` are written into. */
  output: string;
  /** An ISO-639-1 code, or `auto`. */
  language: string;
};
export type TranscriptionResult = { transcript: string; subtitles: string; language: string; words: number; segments: number };
export interface Transcription {
  transcribe(request: TranscriptionRequest): Promise<TranscriptionResult>;
}

export const TRANSCRIPT_FILE = "transcript.raw.json";
export const SUBTITLES_FILE = "subtitles.raw.srt";
const invalid = (message: string) => new ApiError(400, "SPEECH_INVALID", message);
const providerError = (message: string) => new ApiError(502, "SPEECH_PROVIDER", message);

/** Refuse to replace an earlier transcript: record-narration keeps each in its own folder. */
async function prepareOutput(output: string) {
  await mkdir(output, { recursive: true });
  for (const name of [TRANSCRIPT_FILE, SUBTITLES_FILE])
    if (await access(join(output, name)).then(() => true, () => false))
      throw invalid(`${name} already exists in ${output}; use a new folder to keep the earlier transcript`);
}

// --- SRT, as process_audio.py's srt() writes it ------------------------------

function timestamp(seconds: number) {
  let ms = Math.round(seconds * 1000);
  const hours = Math.floor(ms / 3600000);
  ms -= hours * 3600000;
  const minutes = Math.floor(ms / 60000);
  ms -= minutes * 60000;
  const secs = Math.floor(ms / 1000);
  ms -= secs * 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)},${pad(ms, 3)}`;
}
export function transcriptSrt(segments: TranscriptSegment[]): string {
  return segments.map((s, i) => `${i + 1}\n${timestamp(s.start)} --> ${timestamp(s.end)}\n${s.text.trim()}\n`).join("\n");
}

// --- Groq ---------------------------------------------------------------------

/** Groq takes uploads up to 25 MB (https://console.groq.com/docs/speech-to-text). */
export const GROQ_MAX_BYTES = 25 * 1024 * 1024;
const GROQ_TYPES = new Set([".flac", ".mp3", ".mp4", ".mpeg", ".mpga", ".m4a", ".ogg", ".wav", ".webm"]);
// OpenAI-compatible verbose_json names the language in words.
const LANGUAGE_CODES: Record<string, string> = {
  chinese: "zh", english: "en", japanese: "ja", korean: "ko", spanish: "es", french: "fr", german: "de",
  portuguese: "pt", russian: "ru", italian: "it", cantonese: "yue", arabic: "ar", hindi: "hi",
};
const CJK = /[぀-ヿ㐀-鿿가-힯＀-￯]/;

/**
 * Words as faster-whisper writes them: a word of a space-separated language
 * carries its leading space, so joining the words gives the text back.
 */
function spacedWords(words: { word: string; start: number; end: number }[]): TranscriptWord[] {
  const result: TranscriptWord[] = [];
  for (const w of words) {
    const word = String(w.word ?? "").trim();
    if (!word || !Number.isFinite(w.start) || !Number.isFinite(w.end)) continue;
    const previous = result.at(-1)?.word ?? "";
    const spaced = previous && !CJK.test(word[0]) && !CJK.test(previous.at(-1)!) ? ` ${word}` : word;
    result.push({ start: w.start, end: w.end, word: spaced });
  }
  return result;
}

/** Segments that record-narration's srt() accepts: text, rising times, numbered from 1. */
function cleanSegments(segments: { start: number; end: number; text: string }[]): TranscriptSegment[] {
  const result: TranscriptSegment[] = [];
  let previous = 0;
  for (const s of segments) {
    const text = String(s.text ?? "").trim();
    const start = Math.max(Number(s.start), previous);
    const end = Number(s.end);
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    result.push({ id: result.length + 1, start, end, text });
    previous = end;
  }
  return result;
}

export function groqTranscription(options: { baseUrl: string; apiKey: string; modelId: string }): Transcription {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const redact = (text: string) => (options.apiKey ? text.split(options.apiKey).join("[redacted]") : text);
  return {
    async transcribe({ audio, output, language }) {
      const path = resolve(audio);
      const extension = extname(path).toLowerCase();
      if (!GROQ_TYPES.has(extension))
        throw invalid(`Groq transcribes ${[...GROQ_TYPES].join(", ")} files, not ${extension || "this file"}`);
      const size = await stat(path).then((info) => info.size, () => -1);
      if (size < 0) throw invalid("The audio file does not exist");
      if (size > GROQ_MAX_BYTES)
        throw invalid(
          `Groq accepts audio up to 25 MB; this file is ${(size / 1024 / 1024).toFixed(1)} MB. ` +
            "Compress it (for example to MP3) or transcribe it on this computer with faster-whisper.",
        );
      await prepareOutput(output);
      const form = new FormData();
      form.append("file", new Blob([await readFile(path)]), basename(path));
      form.append("model", options.modelId);
      form.append("response_format", "verbose_json");
      form.append("timestamp_granularities[]", "word");
      form.append("timestamp_granularities[]", "segment");
      if (language !== "auto") form.append("language", language);
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/openai/v1/audio/transcriptions`, {
          method: "POST",
          headers: { authorization: `Bearer ${options.apiKey}` },
          body: form,
          redirect: "error",
          signal: AbortSignal.timeout(600_000),
        });
      } catch {
        throw providerError("Could not reach Groq, or it did not answer in time");
      }
      const body = await response.json().catch(() => undefined);
      if (!response.ok) {
        const message = typeof body?.error?.message === "string" ? `: ${body.error.message}` : "";
        throw providerError(redact(`Groq error (HTTP ${response.status})${message}`));
      }
      const segments = cleanSegments(Array.isArray(body?.segments) ? body.segments : []);
      if (!segments.length) throw invalid("No speech was recognised; listen to the recording and check the language");
      const named = typeof body?.language === "string" ? body.language.toLowerCase() : "";
      const transcript: Transcript = {
        audio: path,
        language: language !== "auto" ? language : (LANGUAGE_CODES[named] ?? named) || "auto",
        model: options.modelId,
        words: spacedWords(Array.isArray(body?.words) ? body.words : []),
        segments,
        segmentation: "asr-original",
      };
      return write(output, transcript);
    },
  };
}

async function write(output: string, transcript: Transcript): Promise<TranscriptionResult> {
  const files: [string, string][] = [
    [join(output, TRANSCRIPT_FILE), `${JSON.stringify(transcript, null, 2)}\n`],
    [join(output, SUBTITLES_FILE), transcriptSrt(transcript.segments)],
  ];
  const suffix = `.${randomBytes(6).toString("hex")}.partial`;
  try {
    for (const [path, content] of files) {
      const handle = await open(path + suffix, "wx");
      try {
        await handle.writeFile(content);
      } finally {
        await handle.close();
      }
    }
    for (const [path] of files) await rename(path + suffix, path);
  } catch (error) {
    await Promise.all(files.map(([path]) => rm(path + suffix, { force: true })));
    throw error;
  }
  return {
    transcript: files[0][0],
    subtitles: files[1][0],
    language: transcript.language,
    words: transcript.words.length,
    segments: transcript.segments.length,
  };
}

// --- Local faster-whisper -------------------------------------------------------

export type Runner = (command: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

const runProcess: Runner = (command, args) =>
  new Promise((done) =>
    execFile(command, args, { maxBuffer: 16 * 1024 * 1024, timeout: 3 * 60 * 60 * 1000 }, (error, stdout, stderr) =>
      done({
        code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
        stdout: String(stdout),
        stderr: String(stderr) || (error && typeof error.code !== "number" ? error.message : ""),
      }),
    ),
  );

/** record-narration's processing script, as bundled with the app. */
export function processAudioScript() {
  return join(resolve(process.env.BORING_VIDEO_SKILLS_DIR || "resources/skills"), "record-narration", "scripts", "process_audio.py");
}

/**
 * faster-whisper on this computer, through record-narration's own script, so
 * the transcript is the one the skill would make. Its Python must have
 * faster-whisper; the script's own message says how to install it.
 */
export function localTranscription(options: { modelId: string; run?: Runner; python?: string; script?: string }): Transcription {
  const run = options.run ?? runProcess;
  return {
    async transcribe({ audio, output, language }) {
      await prepareOutput(output);
      const python = options.python ?? (process.env.BORING_VIDEO_PYTHON || "python3");
      const result = await run(python, [
        options.script ?? processAudioScript(),
        "transcribe",
        "--audio",
        resolve(audio),
        "--output",
        resolve(output),
        "--model",
        options.modelId,
        "--language",
        language,
      ]);
      if (result.code !== 0) {
        const detail = /Error: ([\s\S]*)$/.exec(result.stderr.trim())?.[1]?.trim() || result.stderr.trim();
        throw new ApiError(
          502,
          "SPEECH_PROVIDER",
          detail ? `Local transcription failed: ${detail}` : `Local transcription failed (exit ${result.code})`,
        );
      }
      const transcript = JSON.parse(await readFile(join(output, TRANSCRIPT_FILE), "utf8")) as Transcript;
      return {
        transcript: join(output, TRANSCRIPT_FILE),
        subtitles: join(output, SUBTITLES_FILE),
        language: transcript.language,
        words: transcript.words.length,
        segments: transcript.segments.length,
      };
    },
  };
}

// --- The chosen Speech Model ----------------------------------------------------

const GROQ_BASE_URL = "https://api.groq.com";

/** The adapter for a Transcription choice: a saved Provider's model, or `providerId: null` for this computer. */
export function transcriptionFor(choice: { providerId: string | null; modelId: string }): Transcription {
  if (choice.providerId === null) {
    if (!localModels.some((m) => m.id === choice.modelId)) throw invalid("Choose a faster-whisper model");
    return localTranscription({ modelId: choice.modelId });
  }
  const provider = loadProviders().providers.find((p) => p.id === choice.providerId);
  if (!provider) throw new ApiError(409, "SPEECH_UNAVAILABLE", "This Provider no longer exists; choose another in Settings › Speech");
  if (
    !providerCapabilities(provider).includes("transcription") ||
    !speechModels(provider.service, "transcription").some((m) => m.id === choice.modelId)
  )
    throw new ApiError(409, "SPEECH_UNAVAILABLE", `${provider.name} does not offer ${choice.modelId}`);
  const { key } = providerKey(provider);
  if (!key) throw new ApiError(409, "SPEECH_UNAVAILABLE", `Connect ${provider.name} in Settings › Providers first`);
  // Tests and the UI suite point Groq at a fixture server.
  return groqTranscription({ baseUrl: process.env.BORING_VIDEO_GROQ_BASE_URL || GROQ_BASE_URL, apiKey: key, modelId: choice.modelId });
}
