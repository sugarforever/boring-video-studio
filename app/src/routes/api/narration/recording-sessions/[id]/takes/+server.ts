import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import {
  recordingSessions,
  type CardState,
  type Take,
} from "$lib/server/narration/sessions";

// The Takes recorded in this RecordingSession, grouped by Card id, plus the
// per-Card Selection state (which Take is chosen and whether the Card's current
// text has drifted from that Take's snapshot) so the reading view can show the
// Take list, the chosen Selection, and a difference warning.
export const GET = ({ params }: { params: { id: string } }) =>
  api(async () => {
    const service = recordingSessions();
    const session = service.get(params.id);
    if (!session)
      throw new ApiError(404, "NARRATION_NOT_FOUND", "RecordingSession not found");
    const takesByCard: Record<string, Take[]> = {};
    for (const card of session.cards)
      takesByCard[card.id] = service.listTakes(params.id, card.id);
    const states: CardState[] = service.cardStates(params.id);
    return json({ takesByCard, states });
  });
