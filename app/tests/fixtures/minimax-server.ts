import { createServer } from "node:http";

// Stands in for MiniMax's speech API (/v1/get_voice, /v1/t2a_v2 and the
// subtitle download), shaped after
// https://platform.minimax.io/docs/api-reference/speech-t2a-http.
// Audio is the request text in brackets; each character lasts 100 ms; each
// sentence of a request is one subtitle cue.

export type MiniMaxRequest = { path: string; authorization?: string; body: any };
export type MiniMaxFixture = {
  baseUrl: string;
  requests: MiniMaxRequest[];
  /** Answer the next API call with this MiniMax status instead of success. */
  failNext(status: number, message: string, http?: number): void;
  close(): Promise<void>;
};

export const fixtureVoices = {
  system_voice: [
    {
      voice_id: "Chinese (Mandarin)_Reliable_Executive",
      voice_name: "Steady Executive",
      description: ["A steady and reliable male executive voice."],
      created_time: "1970-01-01",
    },
    { voice_id: "male-qn-qingse", voice_name: "青涩青年音色", description: [] },
  ],
  voice_cloning: [{ voice_id: "my-clone", description: ["Cloned from my recording."], created_time: "2026-11-02" }],
  voice_generation: [{ voice_id: "ttv-voice-2026", description: [], created_time: "2026-11-03" }],
};

function cues(text: string) {
  return [...text.matchAll(/[^.!?。！？]+[.!?。！？]*/g)]
    .filter((m) => m[0].trim())
    .map((m) => ({
      text: m[0].trim(),
      time_begin: m.index! * 100,
      time_end: (m.index! + m[0].length) * 100,
      text_begin: m.index!,
      text_end: m.index! + m[0].length,
    }));
}

export async function minimaxFixture(): Promise<MiniMaxFixture> {
  const requests: MiniMaxRequest[] = [];
  const subtitles = new Map<string, unknown>();
  let failure: { status: number; message: string; http: number } | undefined;
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const path = req.url ?? "";
    if (path.startsWith("/subtitles/")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(subtitles.get(path)));
      return;
    }
    requests.push({ path, authorization: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined });
    const send = (body: unknown, http = 200) => {
      res.writeHead(http, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (failure) {
      const { status, message, http } = failure;
      failure = undefined;
      return send({ base_resp: { status_code: status, status_msg: message } }, http);
    }
    const ok = { status_code: 0, status_msg: "success" };
    if (path === "/v1/get_voice") return send({ ...fixtureVoices, base_resp: ok });
    if (path === "/v1/t2a_v2") {
      const text: string = JSON.parse(raw).text;
      const file = `/subtitles/${requests.length}.json`;
      subtitles.set(file, cues(text));
      const address = server.address() as { port: number };
      return send({
        data: {
          audio: Buffer.from(`[${text}]`).toString("hex"),
          status: 2,
          subtitle_file: `http://127.0.0.1:${address.port}${file}`,
        },
        extra_info: { audio_length: text.length * 100, audio_format: "mp3", usage_characters: text.length },
        trace_id: `trace-${requests.length}`,
        base_resp: ok,
      });
    }
    send({ base_resp: { status_code: 2013, status_msg: "unknown path" } }, 404);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    failNext: (status, message, http = 200) => (failure = { status, message, http }),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
