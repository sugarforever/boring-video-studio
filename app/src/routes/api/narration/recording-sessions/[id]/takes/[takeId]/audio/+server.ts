import { api } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { NarrationError, recordingSessions } from "$lib/server/narration/sessions";
import { readFile } from "node:fs/promises";

// Serve a single Take's raw WAV for playback. Scoped to the RecordingSession so
// one session can never read another's audio; the source file is read as-is and
// never modified.
export const GET = ({ params }: { params: { id: string; takeId: string } }) =>
  api(async () => {
    const service = recordingSessions();
    let path: string;
    try {
      ({ path } = service.takeFile(params.id, params.takeId));
    } catch (error) {
      if (error instanceof NarrationError && error.code === "NOT_FOUND")
        throw new ApiError(404, "NARRATION_NOT_FOUND", "Take not found");
      throw error;
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(path);
    } catch {
      throw new ApiError(404, "NARRATION_NOT_FOUND", "Take audio is missing");
    }
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": "audio/wav",
        "content-length": String(bytes.byteLength),
        "cache-control": "no-store",
      },
    });
  });
