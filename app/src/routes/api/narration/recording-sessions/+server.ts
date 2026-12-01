import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { recordingSessions } from "$lib/server/narration/sessions";

export const GET = () => api(async () => json(recordingSessions().list()));

export const POST = ({ request }: { request: Request }) =>
  api(async () => {
    const input = await body(request);
    if (typeof input.script !== "string" || !input.script.trim())
      throw new ApiError(400, "NARRATION_INVALID", "Script text is required");
    if (input.title !== undefined && typeof input.title !== "string")
      throw new ApiError(400, "NARRATION_INVALID", "Invalid title");
    const session = recordingSessions().create({
      title: input.title as string | undefined,
      script: input.script,
    });
    return json(session, { status: 201 });
  });
