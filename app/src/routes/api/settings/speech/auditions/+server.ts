import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { audition } from "$lib/server/speech/auditions";

// Synthesize one sample sentence in a Voice, or reuse the one already kept.
export const POST = ({ request }: { request: Request }) =>
  api(async () => {
    const body = await request.json().catch(() => undefined);
    const { id, cached } = await audition(body);
    return json({ id, cached, url: `/api/settings/speech/auditions/${id}` });
  });
