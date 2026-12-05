import { ApiError } from "../errors";

// Speech errors, shown to the user as written (api.ts passes them through):
// none may carry a Credential.

export const speechInvalid = (message: string) => new ApiError(400, "SPEECH_INVALID", message);
export const speechUnavailable = (message: string) => new ApiError(409, "SPEECH_UNAVAILABLE", message);
export const speechProviderError = (message: string) => new ApiError(502, "SPEECH_PROVIDER", message);

/** A vendor message could echo what it was sent; this removes the key from it. */
export const redactor = (key: string) => (text: string) => (key ? text.split(key).join("[redacted]") : text);
