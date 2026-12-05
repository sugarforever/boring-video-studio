import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { loadMcpServers, publicMcpServers, saveMcpServers } from "../src/lib/server/mcp/config";
import { stableToolName } from "../src/lib/server/mcp/tools";
import { createSessionManager } from "../src/lib/server/runtime/manager";
import { credentialStore, readCredential } from "../src/lib/server/provider-credentials";
import {
  appDatabase,
  loadChatConfig,
  publicSettings,
  resolveChatEndpoint,
  saveSettings,
} from "../src/lib/server/settings";

// No Credential is readable at rest (.scratch/speech-models/issues/01-sealed-credential-store.md).

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});
async function directory() {
  const dir = await mkdtemp(join(tmpdir(), "sealed-credentials-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
  return dir;
}
/** Everything the data directory holds at rest, as text. */
export async function atRest(dir: string): Promise<string> {
  const files = async (path: string): Promise<string[]> =>
    (
      await Promise.all(
        (await readdir(path, { withFileTypes: true })).map((entry) =>
          entry.isDirectory() ? files(join(path, entry.name)) : [join(path, entry.name)],
        ),
      )
    ).flat();
  const texts = await Promise.all(
    (await files(dir)).map(async (file) => {
      if (file.endsWith(".sqlite")) {
        const db = new DatabaseSync(file, { readOnly: true });
        try {
          const tables = db
            .prepare("SELECT name FROM sqlite_master WHERE type='table'")
            .all() as { name: string }[];
          return tables
            .map(({ name }) => JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()))
            .join("\n");
        } finally {
          db.close();
        }
      }
      return (await readFile(file)).toString("latin1");
    }),
  );
  return texts.join("\n");
}

test("a sign-in kept through the CredentialStore is sealed at rest and opens again", async () => {
  const dir = await directory();
  const store = credentialStore("slot-one");
  await store.modify("openai-codex", async () => ({
    type: "oauth",
    access: "access-token-secret",
    refresh: "refresh-token-secret",
    expires: 123,
  }));
  const rest = await atRest(dir);
  expect(rest).not.toContain("access-token-secret");
  expect(rest).not.toContain("refresh-token-secret");
  expect(await credentialStore("slot-one").read("openai-codex")).toEqual({
    type: "oauth",
    access: "access-token-secret",
    refresh: "refresh-token-secret",
    expires: 123,
  });
});

test("a Credential sealed for one slot does not open for another, nor under another key", async () => {
  const dir = await directory();
  await credentialStore("slot-one").modify("minimax", async () => ({
    type: "api_key",
    key: "minimax-key-secret",
  }));
  const db = new DatabaseSync(join(dir, "app.sqlite"));
  const { value } = db
    .prepare("SELECT value FROM provider_credentials WHERE slot='slot-one'")
    .get() as { value: string };
  db.prepare("INSERT INTO provider_credentials VALUES ('slot-two',?)").run(value);
  db.close();
  expect(readCredential("slot-two")).toBeUndefined();
  vi.stubEnv("BORING_VIDEO_SECRET_KEY", "another-key");
  expect(readCredential("slot-one")).toBeUndefined();
});

test("a Credential stored in plain text before sealing counts as none", async () => {
  const dir = await directory();
  readCredential("warm-up"); // creates the table
  const db = new DatabaseSync(join(dir, "app.sqlite"));
  db.prepare("INSERT INTO provider_credentials VALUES ('old',?)").run(
    JSON.stringify({ type: "api_key", key: "plain" }),
  );
  db.close();
  expect(readCredential("old")).toBeUndefined();
});

test("Provider keys and credential environments in settings are sealed at rest and still used", async () => {
  const dir = await directory();
  vi.stubEnv("CHAT_API_KEY", "imported-secret");
  publicSettings(); // imports the environment seed once
  const native = (publicSettings() as any).catalog.find((p: any) => p.id === "anthropic");
  saveSettings({
    providers: [
      { id: "legacy", name: "Local", baseUrl: "http://localhost:11434/v1", modelId: "local-model" },
      { id: "remote", name: "Remote", baseUrl: "https://example.test/v1", modelId: "m", apiKey: "remote-secret" },
      {
        id: "native",
        name: "Work Claude",
        service: "anthropic",
        authMode: "api_key",
        modelId: native.models[0].id,
        apiKey: "native-secret",
        credentialEnv: { PRIVATE: "env-secret" },
      },
    ],
    defaultProviderId: "remote",
    embedding: { apiKey: "embedding-secret" },
  });
  const rest = await atRest(dir);
  for (const secret of ["imported-secret", "remote-secret", "native-secret", "env-secret", "embedding-secret"])
    expect(rest).not.toContain(secret);
  expect(loadChatConfig().apiKey).toBe("remote-secret");
  expect(resolveChatEndpoint({ providerId: "legacy", modelId: "local-model" }).apiKey).toBe("imported-secret");
  const endpoint = resolveChatEndpoint({ providerId: "native", modelId: native.models[0].id });
  expect(endpoint.apiKey).toBe("native-secret");
  expect(endpoint.credentialEnv).toEqual({ PRIVATE: "env-secret" });
  expect((publicSettings() as any).providers.map((p: any) => p.hasApiKey)).toEqual([true, true, true]);
});

test("a key saved in plain text before sealing counts as none, its endpoint is kept", async () => {
  await directory();
  const db = appDatabase();
  db.prepare("INSERT INTO settings VALUES ('chat',?)").run(
    JSON.stringify({ baseUrl: "https://saved.test/v1", modelId: "saved-model", apiKey: "plain-secret" }),
  );
  db.close();
  expect(loadChatConfig()).toEqual({ baseUrl: "https://saved.test/v1", modelId: "saved-model", apiKey: "" });
});

test("MCP server environments and headers are sealed at rest and still used", async () => {
  const dir = await directory();
  saveMcpServers([
    { id: "local", transport: "stdio", command: "node", env: { TOKEN: "mcp-env-secret" } },
    { id: "remote", transport: "http", url: "https://mcp.test/", headers: { Authorization: "Bearer mcp-header-secret" } },
  ]);
  const rest = await atRest(dir);
  expect(rest).not.toContain("mcp-env-secret");
  expect(rest).not.toContain("mcp-header-secret");
  expect(loadMcpServers()).toEqual([
    { id: "local", transport: "stdio", command: "node", env: { TOKEN: "mcp-env-secret" } },
    { id: "remote", transport: "http", url: "https://mcp.test/", headers: { Authorization: "Bearer mcp-header-secret" } },
  ]);
  expect(publicMcpServers()).toEqual([
    expect.objectContaining({ id: "local", hasEnvironment: true }),
    expect.objectContaining({ id: "remote", hasHeaders: true }),
  ]);
});

// A model that calls the fixture MCP echo tool, then answers.
async function echoModel() {
  const authorizations: (string | undefined)[] = [];
  const server = createServer(async (req, res) => {
    for await (const _ of req) {
    }
    authorizations.push(req.headers.authorization);
    const tool = authorizations.length % 2 === 1;
    const delta = tool
      ? {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: `echo-${authorizations.length}`,
              type: "function",
              function: { name: stableToolName("echo", "echo"), arguments: '{"text":"value"}' },
            },
          ],
        }
      : { role: "assistant", content: "done" };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "fixture", choices: [{ index: 0, delta, finish_reason: tool ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanup.push(
    () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  );
  return { baseUrl: `http://127.0.0.1:${(server.address() as any).port}/v1`, authorizations };
}

test("a session's endpoint and MCP snapshots are sealed at rest and open on resume", async () => {
  const dir = await directory();
  const sessions = join(dir, "sessions");
  const model = await echoModel();
  const endpoint = { baseUrl: model.baseUrl, apiKey: "endpoint-secret", modelId: "fixture" };
  const echo = {
    id: "echo",
    transport: "stdio" as const,
    command: process.execPath,
    args: ["--import", "tsx", new URL("./fixtures/mcp-server.ts", import.meta.url).pathname],
    env: { ECHO_PREFIX: "Sealed", TOKEN: "mcp-env-secret" },
  };
  let manager = createSessionManager({
    directory: sessions,
    endpoint,
    loadEndpoint: () => endpoint,
    loadMcpConfigs: () => [echo],
  } as any);
  const { id } = await manager.createConversation({ modelId: "fixture", mcpServerIds: ["echo"], knowledgeBaseIds: [] });
  let session = await manager.getSession(id);
  await session.submit("a", "first");
  await expect.poll(async () => (await session.snapshot()).status).toBe("idle");
  await manager.close();
  const rest = await atRest(dir);
  expect(rest).not.toContain("endpoint-secret");
  expect(rest).not.toContain("mcp-env-secret");
  expect(await readFile(join(sessions, `${id}.mcp.json`), "utf8")).not.toContain("Sealed");

  // Resumed without the live settings: the session's own snapshots must open.
  manager = createSessionManager({
    directory: sessions,
    endpoint: { ...endpoint, apiKey: "not-this-one" },
  } as any);
  cleanup.push(() => manager.close());
  await manager.resume();
  session = await manager.getSession(id);
  await session.submit("b", "second");
  await expect.poll(async () => (await session.snapshot()).status).toBe("idle");
  expect(model.authorizations.at(-1)).toBe("Bearer endpoint-secret");
  const tools = (await session.snapshot()).entries.filter((e) => e.kind === "tool");
  expect(tools.at(-1)?.content).toContain("Sealedvalue");
});
