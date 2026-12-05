import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { productions } from "$lib/server/productions/productions";

export const GET = ({ params }: { params: { id: string } }) => api(async () => json(await productions().get(params.id)));
