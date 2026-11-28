import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { recordingSessions, type Take } from "$lib/server/narration/sessions";

// The Takes recorded in this RecordingSession, grouped by Card id, so the
// reading view can show a per-Card Take list for single-Take playback.
export const GET = ({ params }: { params: { id: string } }) =>
  api(async () => {
    const service = recordingSessions();
    const session = service.get(params.id);
    if (!session)
      throw new ApiError(404, "NARRATION_NOT_FOUND", "RecordingSession not found");
    const byCard: Record<string, Take[]> = {};
    for (const card of session.cards)
      byCard[card.id] = service.listTakes(params.id, card.id);
    return json(byCard);
  });
