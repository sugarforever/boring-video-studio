import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { recordingSessions } from "$lib/server/narration/sessions";

// The capture capability probe for this RecordingSession's reading view. It only
// reads status (microphone permission, helper availability); it never prompts
// for access and never starts a recording.
export const GET = ({ params }: { params: { id: string } }) =>
  api(async () => {
    const service = recordingSessions();
    if (!service.get(params.id))
      throw new ApiError(404, "NARRATION_NOT_FOUND", "RecordingSession not found");
    return json(await service.capabilities());
  });
