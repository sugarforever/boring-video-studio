import { afterEach, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProductions, type ProductionRuntime } from "../../src/lib/server/productions/productions";

// A Production backed by real folders, with the agent faked at the runtime
// edge: conversations remember their working folder, messages are recorded.

const state = globalThis as typeof globalThis & { __productions?: ReturnType<typeof openProductions> };
const cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  delete state.__productions;
  vi.unstubAllEnvs();
});

export const skillsDir = join(import.meta.dirname, "..", "..", "..", "skills", "boring-video");

export async function productionSetup() {
  const dir = await mkdtemp(join(tmpdir(), "production-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", join(dir, "data"));
  vi.stubEnv("BORING_VIDEO_SKILLS_DIR", skillsDir);
  const conversations: { id: string; workingFolder: string }[] = [];
  const messages: { conversationId: string; requestId: string; content: string }[] = [];
  const runtime: ProductionRuntime = {
    async createConversation(workingFolder) {
      const conversation = { id: `conversation-${conversations.length + 1}`, workingFolder };
      conversations.push(conversation);
      return { id: conversation.id };
    },
    async submit(conversationId, requestId, content) {
      messages.push({ conversationId, requestId, content });
      return { id: requestId };
    },
  };
  const service = (state.__productions = openProductions({ runtime }));
  cleanup.push(() => service.close());
  service.setProductionsFolder(join(dir, "Productions"));
  return { dir, service, conversations, messages };
}

export async function call(
  handler: (event: any) => Promise<Response> | Response,
  method: string,
  path: string,
  body?: unknown,
  params: Record<string, string> = {},
) {
  const request = new Request(`http://127.0.0.1:4000${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:4000" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await handler({ request, params, url: new URL(request.url) });
  return { status: response.status, body: await response.json() };
}

export async function write(folder: string, path: string, text: string) {
  await mkdir(join(folder, path, ".."), { recursive: true });
  await writeFile(join(folder, path), text);
}
