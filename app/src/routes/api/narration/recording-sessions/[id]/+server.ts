import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { NarrationError, recordingSessions } from "$lib/server/narration/sessions";

export const GET = ({ params }: { params: { id: string } }) =>
  api(async () => {
    const session = recordingSessions().get(params.id);
    if (!session)
      throw new ApiError(404, "NARRATION_NOT_FOUND", "RecordingSession not found");
    return json(session);
  });

// One endpoint applies an operation, named by `op`, so the reading UI drives
// Card structure and recording through a single business interface. Start and
// stop are their own ops: start, stop and Card-flip stay independent, and flip
// (a reading-position change) never calls the service at all.
export const POST = ({
  params,
  request,
}: {
  params: { id: string };
  request: Request;
}) =>
  api(async () => {
    const service = recordingSessions();
    if (!service.get(params.id))
      throw new ApiError(404, "NARRATION_NOT_FOUND", "RecordingSession not found");
    const input = await body(request);
    try {
      switch (input.op) {
        case "edit": {
          if (typeof input.cardId !== "string" || typeof input.text !== "string")
            throw new ApiError(400, "NARRATION_INVALID", "cardId and text are required");
          return json(service.editCardText(params.id, input.cardId, input.text));
        }
        case "reorder": {
          if (!Array.isArray(input.order) || !input.order.every((x) => typeof x === "string"))
            throw new ApiError(400, "NARRATION_INVALID", "order must be card ids");
          return json(service.reorderCards(params.id, input.order as string[]));
        }
        case "split": {
          if (typeof input.cardId !== "string" || typeof input.offset !== "number")
            throw new ApiError(400, "NARRATION_INVALID", "cardId and offset are required");
          return json(service.splitCard(params.id, input.cardId, input.offset));
        }
        case "merge": {
          if (typeof input.cardId !== "string")
            throw new ApiError(400, "NARRATION_INVALID", "cardId is required");
          return json(service.mergeCards(params.id, input.cardId));
        }
        case "record.start": {
          if (typeof input.cardId !== "string")
            throw new ApiError(400, "NARRATION_INVALID", "cardId is required");
          return json(await service.startRecording(params.id, input.cardId));
        }
        case "record.stop": {
          return json(await service.stopRecording(params.id));
        }
        case "permission.request": {
          // Only reached from the user's explicit "Allow microphone" action.
          return json(await service.requestMicrophoneAccess());
        }
        default:
          throw new ApiError(400, "NARRATION_INVALID", "Unknown op");
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error instanceof NarrationError) throw narrationStatus(error);
      throw error;
    }
  });

// A missing Card is a 404; a well-formed but refused edit (bad permutation,
// empty split, nothing after to merge) is a 400; a blocked microphone and a
// recording-state conflict each get their own code so the UI can show a clear
// state.
function narrationStatus(error: NarrationError): ApiError {
  switch (error.code) {
    case "NOT_FOUND":
      return new ApiError(404, "NARRATION_NOT_FOUND", error.message);
    case "BLOCKED":
      return new ApiError(409, "NARRATION_BLOCKED", error.message);
    case "CONFLICT":
      return new ApiError(409, "NARRATION_CONFLICT", error.message);
    default:
      return new ApiError(400, "NARRATION_INVALID", error.message);
  }
}
