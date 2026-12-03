import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { productions } from "$lib/server/productions/productions";

// The Production's Artifacts, from the skill package's declaration (ADR 0004).
export const GET = ({ params }: { params: { id: string } }) =>
  api(async () => json(await productions().artifacts(params.id), { headers: { "cache-control": "no-store" } }));
