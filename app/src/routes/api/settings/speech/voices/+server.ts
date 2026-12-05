import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { providerVoices } from "$lib/server/speech/synthesis";

// A Synthesis Provider's Voices for the Voice picker. Listing never synthesizes.
export const GET = ({ url }: { url: URL }) =>
  api(async () => {
    const providerId = url.searchParams.get("providerId");
    if (!providerId) throw new ApiError(400, "SPEECH_INVALID", "Choose a Synthesis Provider");
    const refresh = url.searchParams.get("refresh") === "1";
    return json({ voices: await providerVoices(providerId, { refresh }) });
  });
