import { access, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { ApiError } from "../errors";
import { dataDirectory } from "../shared/sqlite";
import { synthesisFor } from "./synthesis";

// An Audition: one sample sentence in a Voice, synthesized only when the user
// presses Audition, and kept by Provider, Voice, Speech Model and text, so
// playing it again costs nothing (.scratch/speech-models/issues/06-voice-picker-with-audition.md).

export const AUDITION_MAX_CHARACTERS = 300;
const ID = /^[0-9a-f]{32}$/;
const folder = () => join(dataDirectory(), "speech", "auditions");
const running = new Map<string, Promise<void>>();

export type AuditionRequest = { providerId: string; modelId: string; voiceId: string; text: string };

/** The Audition's id, synthesizing it first unless it is already kept. */
export async function audition(request: AuditionRequest): Promise<{ id: string; cached: boolean }> {
  const { providerId, modelId, voiceId } = request ?? {};
  const text = typeof request?.text === "string" ? request.text.trim() : "";
  if (![providerId, modelId, voiceId].every((v) => typeof v === "string" && v))
    throw new ApiError(400, "SPEECH_INVALID", "Choose a Provider, Speech Model and Voice");
  if (!text || text.length > AUDITION_MAX_CHARACTERS)
    throw new ApiError(400, "SPEECH_INVALID", `An Audition is one sentence of at most ${AUDITION_MAX_CHARACTERS} characters`);
  const id = createHash("sha256")
    .update(JSON.stringify([providerId, voiceId, modelId, text]))
    .digest("hex")
    .slice(0, 32);
  if (await auditionFile(id).then(() => true, () => false)) return { id, cached: true };
  let task = running.get(id);
  if (!task) {
    task = (async () => {
      await mkdir(folder(), { recursive: true });
      await synthesisFor(providerId).synthesize({ text, modelId, voiceId, destination: folder(), name: id });
    })();
    running.set(id, task);
    void task.catch(() => {}).finally(() => running.delete(id));
  }
  await task;
  return { id, cached: false };
}

/** The kept Audition's audio file, or FILE_NOT_FOUND. */
export async function auditionFile(id: string): Promise<string> {
  if (!ID.test(id)) throw new ApiError(404, "FILE_NOT_FOUND", "File not found");
  const path = join(folder(), `${id}.mp3`);
  try {
    await access(path);
  } catch {
    throw new ApiError(404, "FILE_NOT_FOUND", "File not found");
  }
  return path;
}
