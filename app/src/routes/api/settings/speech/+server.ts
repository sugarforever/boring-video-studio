import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { publicSpeechSettings, saveSpeechSettings } from "$lib/server/speech/settings";

export const GET = () => api(() => json(publicSpeechSettings()));
export const POST = ({ request }: { request: Request }) =>
  api(async () => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      body = undefined;
    }
    return json(saveSpeechSettings(body));
  });
