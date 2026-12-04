import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { productions } from "$lib/server/productions/productions";

// A Production's Inbox: what waits on the user. Review Requests the agent
// raised with the review helper stay here until a Review covers them.
export const GET = ({ params }: { params: { id: string } }) =>
  api(async () => json(await productions().inbox(params.id), { headers: { "cache-control": "no-store" } }));
