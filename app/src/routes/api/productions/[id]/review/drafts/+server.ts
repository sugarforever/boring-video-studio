import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { productions } from "$lib/server/productions/productions";
import type { TextAnchor } from "$lib/productions";

// Add a Draft Comment to the pending Review, or discard the whole pending Review.
// Draft Comments never reach the agent until the Review is submitted.
export const POST = ({ params, request }: { params: { id: string }; request: Request }) =>
  api(async () => {
    const input = await body(request);
    const invalid = (message: string) => new ApiError(400, "PRODUCTION_INVALID", message);
    if (typeof input.artifactId !== "string") throw invalid("Choose an Artifact");
    if (typeof input.body !== "string") throw invalid("Write the Comment");
    if (input.anchor !== undefined && (typeof input.anchor !== "object" || input.anchor === null || Array.isArray(input.anchor)))
      throw invalid("Invalid Anchor");
    const draft = await productions().draft(params.id, {
      artifactId: input.artifactId,
      body: input.body,
      anchor: input.anchor as TextAnchor | undefined,
    });
    return json(draft, { status: 201 });
  });

export const DELETE = ({ params }: { params: { id: string } }) =>
  api(async () => {
    productions().discard(params.id);
    return json({ ok: true });
  });
