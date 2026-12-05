import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { productions } from "$lib/server/productions/productions";

// What changed in one Artifact since the user's Reviewed Version, and which of
// their Threads the Revision addressed.
export const GET = ({ params }: { params: { id: string; artifactId: string } }) =>
  api(async () => json(await productions().changes(params.id, params.artifactId), { headers: { "cache-control": "no-store" } }));
