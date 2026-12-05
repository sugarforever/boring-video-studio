import { access, constants, open, rename, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { ApiError } from "../errors";
import { speechModels } from "./catalog";
import { splitText, toSrt, type Cue } from "./text";
import type { Synthesis, SynthesisRequest, SynthesisResult, Voice, VoiceKind } from "./voices";

// MiniMax Synthesis, ported from skills/boring-video/minimax-tts: Voices from
// /v1/get_voice, speech from /v1/t2a_v2 with sentence subtitles.
// https://platform.minimax.io/docs/api-reference/speech-t2a-http

const BASE_URLS: Record<string, string> = {
  minimax: "https://api.minimax.io",
  "minimax-cn": "https://api.minimaxi.com",
};
/** The speech API of a MiniMax Provider's region. */
export function synthesisBaseUrl(service: string): string {
  const url = BASE_URLS[service];
  if (!url) throw new Error(`No MiniMax speech API for ${service}`);
  return url;
}

/**
 * MiniMax accepts under 10,000 characters per request and recommends
 * streaming above 3,000; longer texts are split below that.
 */
const MAX_CHARACTERS = 3000;
const TIMEOUT_MS = 180_000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

type Options = { providerId: string; baseUrl: string; apiKey: string; maxCharacters?: number };

const providerError = (message: string) => new ApiError(502, "SPEECH_PROVIDER", message);
const invalid = (message: string) => new ApiError(400, "SPEECH_INVALID", message);

function checkUrl(url: string) {
  const parsed = new URL(url);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback))
    throw providerError("MiniMax returned a URL that is not HTTPS");
  return parsed;
}

export function minimaxSynthesis(options: Options): Synthesis {
  const { providerId, apiKey } = options;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const maxCharacters = options.maxCharacters ?? MAX_CHARACTERS;
  // A vendor message could echo what it was sent; never pass the key on.
  const redact = (text: string) => (apiKey ? text.split(apiKey).join("[redacted]") : text);

  async function call(path: string, body: unknown): Promise<any> {
    let response: Response;
    try {
      response = await fetch(checkUrl(`${baseUrl}/v1/${path}`), {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        // The Credential must never follow a redirect to another host.
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw providerError("Could not reach MiniMax, or it did not answer in time");
    }
    const result = await response.json().catch(() => undefined);
    const status = result?.base_resp?.status_code;
    const message = typeof result?.base_resp?.status_msg === "string" ? result.base_resp.status_msg : "";
    if (!response.ok || status !== 0) {
      const code = status !== undefined && status !== 0 ? `error ${status}` : "error";
      throw providerError(
        redact(`MiniMax ${code}${message ? `: ${message}` : ""}${response.ok ? "" : ` (HTTP ${response.status})`}`),
      );
    }
    return result;
  }

  async function listVoices(): Promise<Voice[]> {
    const result = await call("get_voice", { voice_type: "all" });
    const map = (items: unknown, kind: VoiceKind): Voice[] =>
      (Array.isArray(items) ? items : [])
        .filter((v) => v && typeof v.voice_id === "string" && v.voice_id)
        .map(({ voice_id, voice_name, description, ...extra }) => ({
          provider: providerId,
          id: voice_id,
          name: typeof voice_name === "string" && voice_name ? voice_name : voice_id,
          // System Voice ids start with their language: "Chinese (Mandarin)_Reliable_Executive".
          language:
            kind === "system" ? (/^([A-Z][A-Za-z]*(?: [A-Za-z]+)*(?: \([^)]+\))?)_/.exec(voice_id)?.[1] ?? null) : null,
          description: Array.isArray(description)
            ? description.filter((d) => typeof d === "string").join(" ")
            : typeof description === "string"
              ? description
              : "",
          kind,
          extra,
        }));
    // The account's own Voices first.
    return [
      ...map(result.voice_cloning, "cloned"),
      ...map(result.voice_generation, "generated"),
      ...map(result.system_voice, "system"),
    ];
  }

  async function subtitleCues(url: unknown, part: number): Promise<Cue[]> {
    if (typeof url !== "string" || !url) throw providerError(`MiniMax returned no subtitles for part ${part}`);
    let raw: unknown;
    try {
      // A signed download link: it needs no Credential, so none is sent.
      const response = await fetch(checkUrl(url), { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw Error();
      raw = await response.json();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw providerError(`Could not download MiniMax's subtitles for part ${part}`);
    }
    if (!Array.isArray(raw) || !raw.length) throw providerError(`MiniMax's subtitles for part ${part} are empty`);
    let previous = 0;
    return raw.map((cue, i) => {
      const { time_begin: start, time_end: end, text } = cue ?? {};
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < previous ||
        Math.round(end) <= Math.round(start) ||
        typeof text !== "string" ||
        !text.trim()
      )
        throw providerError(`MiniMax's subtitle ${i + 1} of part ${part} has invalid text or timing`);
      previous = end;
      return { start, end, text: text.split(/\s+/).filter(Boolean).join(" ") };
    });
  }

  async function synthesize(request: SynthesisRequest): Promise<SynthesisResult> {
    const { modelId, voiceId, name } = request;
    const text = typeof request.text === "string" ? request.text.trim() : "";
    const speed = request.speed ?? 1;
    const language = request.language ?? "auto";
    if (!NAME.test(name ?? "")) throw invalid("The result name must be letters, digits, '.', '_' or '-'");
    if (!text) throw invalid("There is no text to synthesize");
    if (typeof voiceId !== "string" || !voiceId.trim()) throw invalid("Choose a Voice");
    if (!speechModels("minimax", "synthesis").some((m) => m.id === modelId))
      throw invalid("Choose a MiniMax Speech Model");
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) throw invalid("Speed must be between 0.5 and 2");

    // Check the destination before any paid request.
    const destination = resolve(request.destination);
    const target = (extension: string) => {
      const path = join(destination, `${name}.${extension}`);
      if (!path.startsWith(destination + sep)) throw invalid("The result name must stay inside its folder");
      return path;
    };
    const paths = { audio: target("mp3"), subtitles: target("srt"), metadata: target("json") };
    try {
      await access(destination, constants.W_OK);
    } catch {
      throw invalid("The destination folder does not exist or cannot be written");
    }
    for (const path of Object.values(paths)) {
      const exists = await access(path).then(
        () => true,
        () => false,
      );
      if (exists) throw invalid(`${name} already exists in the destination; choose a new name`);
    }

    const audio: Buffer[] = [];
    const cues: Cue[] = [];
    const parts: { characters: number; durationMs: number; traceId?: string }[] = [];
    let offset = 0;
    for (const [i, part] of splitText(text, maxCharacters).entries()) {
      const result = await call("t2a_v2", {
        model: modelId,
        text: part,
        stream: false,
        language_boost: language,
        output_format: "hex",
        voice_setting: { voice_id: voiceId, speed, vol: 1, pitch: 0 },
        audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3", channel: 1 },
        subtitle_enable: true,
        subtitle_type: "sentence",
      });
      const data = result.data ?? {};
      if (data.status !== 2 || typeof data.audio !== "string" || !data.audio)
        throw providerError(`MiniMax returned no finished audio for part ${i + 1}`);
      let bytes: Buffer = Buffer.from(data.audio, "hex");
      // Parts after the first lose their ID3 tag, so the joined file has one.
      if (i > 0) bytes = withoutId3(bytes);
      const partCues = await subtitleCues(data.subtitle_file, i + 1);
      const length = Number(result.extra_info?.audio_length);
      const durationMs = Number.isFinite(length) && length > 0 ? length : partCues.at(-1)!.end;
      audio.push(bytes);
      cues.push(...partCues.map((c) => ({ ...c, start: c.start + offset, end: c.end + offset })));
      parts.push({ characters: part.length, durationMs, traceId: result.trace_id });
      offset += durationMs;
    }

    const metadata = {
      provider: providerId,
      model: modelId,
      voiceId,
      language,
      speed,
      durationMs: offset,
      parts,
    };
    await writeAll([
      [paths.audio, Buffer.concat(audio)],
      [paths.subtitles, toSrt(cues)],
      [paths.metadata, `${JSON.stringify(metadata, null, 2)}\n`],
    ]);
    return { ...paths, durationMs: offset, parts: parts.length };
  }

  return { listVoices, synthesize };
}

/** An ID3v2 tag at the start of an MP3, removed. */
function withoutId3(bytes: Buffer): Buffer {
  if (bytes.length < 10 || bytes.toString("latin1", 0, 3) !== "ID3") return bytes;
  const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
  const footer = bytes[5] & 0x10 ? 10 : 0;
  return bytes.subarray(10 + size + footer);
}

/** Write each file beside its final path, then move them all in; nothing is left half-written. */
async function writeAll(files: [string, string | Buffer][]) {
  const suffix = `.${randomBytes(6).toString("hex")}.partial`;
  const written: string[] = [];
  try {
    for (const [path, content] of files) {
      const handle = await open(path + suffix, "wx");
      written.push(path + suffix);
      try {
        await handle.writeFile(content);
      } finally {
        await handle.close();
      }
    }
    for (const [path] of files) await rename(path + suffix, path);
  } catch (error) {
    await Promise.all(written.map((path) => rm(path, { force: true })));
    throw error;
  }
}
