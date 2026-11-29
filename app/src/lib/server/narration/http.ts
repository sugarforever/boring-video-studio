import { ApiError } from "$lib/server/errors";
import { NarrationError } from "./sessions";

// Map a domain NarrationError to the HTTP ApiError the narration routes return,
// in one place so every narration endpoint renders the same status for the same
// code: a missing entity is a 404; a well-formed but refused edit (bad
// permutation, empty split, missing Selection) is a 400; a blocked microphone or
// assembly helper and a recording-state conflict each get their own code so the
// UI can show a clear state.
export function narrationStatus(error: NarrationError): ApiError {
  switch (error.code) {
    case "NOT_FOUND":
      return new ApiError(404, "NARRATION_NOT_FOUND", error.message);
    case "BLOCKED":
      return new ApiError(409, "NARRATION_BLOCKED", error.message);
    case "CONFLICT":
      return new ApiError(409, "NARRATION_CONFLICT", error.message);
    // A split/merge refused because the Card already has Takes gets its own code
    // so the UI can show the preserve-original prompt (a safe fixed message)
    // instead of a generic invalid-request text.
    case "HAS_TAKES":
      return new ApiError(409, "NARRATION_HAS_TAKES", error.message);
    default:
      return new ApiError(400, "NARRATION_INVALID", error.message);
  }
}
