import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { productions } from "$lib/server/productions/productions";

// The Productions folder: where new Productions are created.
export const GET = () => api(async () => json({ folder: productions().productionsFolder() }));

export const PUT = ({ request }: { request: Request }) =>
  api(async () => {
    const input = await body(request);
    return json({ folder: productions().setProductionsFolder(input.folder as string) });
  });
