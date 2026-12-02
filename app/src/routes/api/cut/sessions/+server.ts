import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { cutSessions } from "$lib/server/cut/sessions";
import { ASPECT_RATIOS, type AspectRatio } from "$lib/cut/manifest";

export const GET = () => api(async () => json(cutSessions().list()));

export const POST = ({ request }: { request: Request }) =>
  api(async () => {
    const input = await body(request);
    const invalid = (message: string) => new ApiError(400, "CUT_INVALID", message);
    if (typeof input.brief !== "string") throw invalid("Describe what the cut should explain");
    if (input.title !== undefined && typeof input.title !== "string") throw invalid("Invalid title");
    if (input.length !== undefined && typeof input.length !== "string") throw invalid("Invalid length");
    if (input.aspectRatio !== undefined && !(String(input.aspectRatio) in ASPECT_RATIOS)) throw invalid("Unknown aspect ratio");
    if (input.sources !== undefined && !(Array.isArray(input.sources) && input.sources.every((s) => typeof s === "string")))
      throw invalid("Sources must be a list of paths or links");
    const created = await cutSessions().create({
      title: input.title as string | undefined,
      brief: input.brief,
      aspectRatio: input.aspectRatio as AspectRatio | undefined,
      sources: input.sources as string[] | undefined,
      length: input.length as string | undefined,
    });
    return json(created, { status: 201 });
  });
