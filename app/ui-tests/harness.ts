import { test as base, expect, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { connectBackend } from "../desktop/backend-client.mjs";
import { minimaxFixture, type MiniMaxFixture } from "../tests/fixtures/minimax-server";

export { expect };

/** A request the fixture model received. */
export type ModelRequest = { body: any; authorization: string | undefined };

export type Studio = {
  /** The backend's origin. */
  origin: string;
  /** The backend's bearer token. */
  token: string;
  /** This test's data directory; removed afterwards. */
  directory: string;
  /** The fixture model's OpenAI-compatible base URL. */
  modelUrl: string;
  /** Requests the fixture model received, in order. */
  requests: ModelRequest[];
  /** Stands in for MiniMax's speech API; every MiniMax Provider uses it, with MINIMAX_API_KEY set. */
  minimax: MiniMaxFixture;
  /** Tool calls the fixture model makes, one per request, before it answers in words again. */
  toolCalls: [name: string, args: object][];
};

/**
 * An OpenAI-compatible model that lists one model and answers every chat with
 * the same words, unless a tool call is queued: then it makes that call.
 */
export const MODEL_REPLY = "Video workspace ready";

async function fixtureModel(requests: ModelRequest[], toolCalls: [string, object][]) {
  const server: Server = createServer(async (request, response) => {
    if (request.method === "GET") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: "fixture-video-model", created: 1 }] }));
      return;
    }
    let raw = "";
    for await (const chunk of request) raw += chunk;
    requests.push({ body: JSON.parse(raw), authorization: request.headers.authorization });
    response.writeHead(200, { "content-type": "text/event-stream" });
    const call = toolCalls.shift();
    const answer = call
      ? { role: "assistant", tool_calls: [{ index: 0, id: `call-${requests.length}`, type: "function", function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }
      : { role: "assistant", content: MODEL_REPLY };
    for (const [delta, finish_reason] of [[answer, null], [{}, call ? "tool_calls" : "stop"]])
      response.write(`data: ${JSON.stringify({ id: "ui", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return server;
}

/**
 * Each test gets its own backend on a fresh data directory, with the fixture
 * model as the default ("Legacy chat") provider, and a page signed in to it.
 * The page fails the test on any uncaught page error.
 */
export const test = base.extend<{ studio: Studio }>({
  studio: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), "boring-video-ui-"));
    const requests: ModelRequest[] = [];
    const toolCalls: [string, object][] = [];
    const model = await fixtureModel(requests, toolCalls);
    const modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
    const minimax = await minimaxFixture();
    let backend: { origin: string; token: string; close(): Promise<void> } | undefined;
    try {
      backend = await connectBackend({
        directory,
        node: process.execPath,
        server: resolve("server.mjs"),
        env: {
          CHAT_BASE_URL: modelUrl,
          CHAT_MODEL_ID: "local",
          CHAT_API_KEY: "",
          // Stub the Swift capture transport with an in-process fake that writes a
          // valid silent WAV. This drives the record → playback UI with no helper and
          // no microphone; it is NOT a real-capture or audio-quality check.
          NARRATION_CAPTURE_FAKE: "1",
          BORING_VIDEO_MINIMAX_BASE_URL: minimax.baseUrl,
          MINIMAX_API_KEY: "fixture-minimax-key",
        },
      });
      await use({ origin: backend!.origin, token: backend!.token, directory, modelUrl, requests, minimax, toolCalls });
    } finally {
      await backend?.close();
      await minimax.close();
      model.closeAllConnections();
      await new Promise((done) => model.close(done));
      await rm(directory, { recursive: true, force: true });
    }
  },
  page: async ({ browser, studio }, use) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 850 },
      extraHTTPHeaders: { authorization: `Bearer ${studio.token}` },
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await use(page);
    await context.close();
    expect(errors).toEqual([]);
  },
});

/** Save a screenshot beside the other UI screenshots, for review. */
export function snapshot(page: Page, name: string) {
  return page.screenshot({ path: `test-results/${name}.png` });
}
