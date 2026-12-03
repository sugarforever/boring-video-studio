import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { productions } from "$lib/server/productions/productions";

export const GET = () => api(async () => json(await productions().list()));

export const POST = ({ request }: { request: Request }) =>
  api(async () => {
    const input = await body(request);
    const invalid = (message: string) => new ApiError(400, "PRODUCTION_INVALID", message);
    if (input.startingPoint !== "topic") throw invalid("Unknown Starting Point");
    if (typeof input.topic !== "string") throw invalid("Describe the Topic");
    if (input.title !== undefined && typeof input.title !== "string") throw invalid("Invalid title");
    const created = await productions().start({
      startingPoint: "topic",
      topic: input.topic,
      title: input.title as string | undefined,
    });
    return json(created, { status: 201 });
  });
