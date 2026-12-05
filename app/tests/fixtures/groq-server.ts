import { createServer } from "node:http";

// Stands in for Groq's OpenAI-compatible transcription endpoint
// (https://console.groq.com/docs/speech-to-text) with a verbose_json answer:
// words without leading spaces, segments numbered from 0, the language named.

export type GroqRequest = { path: string; authorization?: string; fields: Record<string, string[]>; fileName?: string; fileSize?: number };
export type GroqFixture = {
  baseUrl: string;
  requests: GroqRequest[];
  failNext(status: number, message: string): void;
  close(): Promise<void>;
};

export const groqAnswer = {
  task: "transcribe",
  language: "English",
  duration: 2.4,
  text: " Hello world. Good morning.",
  segments: [
    { id: 0, seek: 0, start: 0, end: 1.2, text: " Hello world.", tokens: [1], temperature: 0, avg_logprob: -0.2, compression_ratio: 1, no_speech_prob: 0 },
    { id: 1, seek: 0, start: 1.2, end: 2.4, text: " Good morning.", tokens: [2], temperature: 0, avg_logprob: -0.2, compression_ratio: 1, no_speech_prob: 0 },
  ],
  words: [
    { word: "Hello", start: 0, end: 0.5 },
    { word: "world.", start: 0.5, end: 1.2 },
    { word: "Good", start: 1.2, end: 1.7 },
    { word: "morning.", start: 1.7, end: 2.4 },
  ],
  x_groq: { id: "req_fixture" },
};

export async function groqFixture(): Promise<GroqFixture> {
  const requests: GroqRequest[] = [];
  let failure: { status: number; message: string } | undefined;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const form = await new Request("http://fixture", {
      method: "POST",
      headers: { "content-type": req.headers["content-type"] ?? "" },
      body: Buffer.concat(chunks),
    })
      .formData()
      .catch(() => undefined);
    const fields: Record<string, string[]> = {};
    let fileName: string | undefined;
    let fileSize: number | undefined;
    form?.forEach((value, key) => {
      if (typeof value === "string") (fields[key] ??= []).push(value);
      else {
        fileName = value.name;
        fileSize = value.size;
      }
    });
    requests.push({ path: req.url ?? "", authorization: req.headers.authorization, fields, fileName, fileSize });
    res.setHeader("content-type", "application/json");
    if (failure) {
      const { status, message } = failure;
      failure = undefined;
      res.writeHead(status);
      res.end(JSON.stringify({ error: { message, type: "invalid_request_error" } }));
      return;
    }
    res.writeHead(200);
    res.end(JSON.stringify(groqAnswer));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    requests,
    failNext: (status, message) => (failure = { status, message }),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
