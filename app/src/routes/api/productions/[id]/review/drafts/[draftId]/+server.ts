import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { productions } from "$lib/server/productions/productions";

// Discard one Draft Comment from the pending Review.
export const DELETE = ({ params }: { params: { id: string; draftId: string } }) =>
  api(async () => {
    productions().discard(params.id, params.draftId);
    return json({ ok: true });
  });
