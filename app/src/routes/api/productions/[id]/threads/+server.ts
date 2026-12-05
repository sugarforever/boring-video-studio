import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { productions } from "$lib/server/productions/productions";
import type { TextAnchor } from "$lib/productions";

// A Production's Threads (`?artifact=<id>` for one Artifact), and starting one
// with a Comment that is sent to the agent on its own.
export const GET = ({ params, url }: { params: { id: string }; url: URL }) =>
  api(async () =>
    json(await productions().threads(params.id, url.searchParams.get("artifact") ?? undefined), {
      headers: { "cache-control": "no-store" },
    }),
  );

export const POST = ({ params, request }: { params: { id: string }; request: Request }) =>
  api(async () => {
    const input = await body(request);
    const invalid = (message: string) => new ApiError(400, "PRODUCTION_INVALID", message);
    if (typeof input.artifactId !== "string") throw invalid("Choose an Artifact");
    if (typeof input.body !== "string") throw invalid("Write the Comment");
    if (input.anchor !== undefined && (typeof input.anchor !== "object" || input.anchor === null || Array.isArray(input.anchor)))
      throw invalid("Invalid Anchor");
    const thread = await productions().comment(params.id, {
      artifactId: input.artifactId,
      body: input.body,
      anchor: input.anchor as TextAnchor | undefined,
    });
    return json(thread, { status: 201 });
  });
