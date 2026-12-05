import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { productions } from "$lib/server/productions/productions";

export const GET = ({ params }: { params: { id: string } }) => api(async () => json(await productions().voice(params.id)));

export const POST = ({ params, request }: { params: { id: string }; request: Request }) =>
  api(async () => json(await productions().chooseVoice(params.id, await request.json().catch(() => ({})))));
