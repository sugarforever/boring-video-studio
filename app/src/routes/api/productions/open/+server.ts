import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { productions } from "$lib/server/productions/productions";

// Open any existing folder as a Production; an already known folder returns its Production.
export const POST = ({ request }: { request: Request }) =>
  api(async () => {
    const input = await body(request);
    const { production, created } = await productions().open(input.folder as string);
    return json(production, { status: created ? 201 : 200 });
  });
