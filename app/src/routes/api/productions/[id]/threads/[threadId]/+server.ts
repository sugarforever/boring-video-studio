import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { productions } from "$lib/server/productions/productions";

// The user's actions on a Thread: reply (sent to the agent), resolve, reopen.
// Only the user resolves; agents reply with the review helper.
export const POST = ({ params, request }: { params: { id: string; threadId: string }; request: Request }) =>
  api(async () => {
    const input = await body(request);
    const service = productions();
    if (input.op === "reply")
      return json(await service.act(params.id, params.threadId, { op: "reply", body: input.body as string }));
    if (input.op === "resolve" || input.op === "reopen")
      return json(await service.act(params.id, params.threadId, { op: input.op }));
    throw new ApiError(400, "PRODUCTION_INVALID", "Unknown action");
  });
