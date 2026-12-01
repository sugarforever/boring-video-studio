import { api } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { NarrationError, recordingSessions } from "$lib/server/narration/sessions";
import { narrationStatus } from "$lib/server/narration/http";
import { readFile } from "node:fs/promises";

// Serve the Assembled Audio — the Selections joined in Card order — as a single
// WAV. The preview and the export are the same bytes from the same assembly, so
// the narrator hears exactly what they export. Export is gated in the service:
// when any Card lacks a Selection the assembly is refused and the missing Cards
// are named (a 400). `?download=1` returns it as an attachment.
export const GET = ({
  params,
  url,
}: {
  params: { id: string };
  url: URL;
}) =>
  api(async () => {
    const service = recordingSessions();
    const session = service.get(params.id);
    if (!session)
      throw new ApiError(404, "NARRATION_NOT_FOUND", "RecordingSession not found");

    let path: string;
    try {
      ({ path } = await service.assembleAudio(params.id));
    } catch (error) {
      if (error instanceof NarrationError) throw narrationStatus(error);
      throw error;
    }

    let bytes: Buffer;
    try {
      bytes = await readFile(path);
    } catch {
      throw new ApiError(404, "NARRATION_NOT_FOUND", "Assembled Audio is missing");
    }
    const headers: Record<string, string> = {
      "content-type": "audio/wav",
      "content-length": String(bytes.byteLength),
      "cache-control": "no-store",
    };
    if (url.searchParams.get("download") === "1") {
      const name = (session.title || "narration").replace(/[^\w.-]+/g, "_");
      headers["content-disposition"] = `attachment; filename="${name}.wav"`;
    }
    return new Response(new Uint8Array(bytes), { headers });
  });
