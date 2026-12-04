import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { productions } from "$lib/server/productions/productions";

// The user's pending Review and the submitted Reviews; submitting the pending
// Review with one Verdict (approve, request_changes or comment), an optional
// summary, and the Artifacts reviewed with the version the user saw.
export const GET = ({ params }: { params: { id: string } }) =>
  api(async () => json(await productions().review(params.id), { headers: { "cache-control": "no-store" } }));

export const POST = ({ params, request }: { params: { id: string }; request: Request }) =>
  api(async () => {
    const input = await body(request);
    const review = await productions().submit(params.id, {
      verdict: input.verdict,
      summary: input.summary,
      artifacts: input.artifacts,
    });
    return json(review, { status: 201 });
  });
