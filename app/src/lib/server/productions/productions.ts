import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { ApiError } from "$lib/server/errors";
import { resolveInside } from "$lib/server/cut/files";
import type { ProductionArtifact, ProductionArtifacts, ProductionSummary, StartingPoint, TextAnchor, Thread } from "$lib/productions";
import { locate } from "$lib/anchors";
import { listArtifacts, loadDeclaration } from "./artifacts";
import { newThreadId, readThreads, threadPath, writeThread } from "./threads";

// A Production is one folder that holds all its facts and is the agent's
// working folder (docs/contexts/production/GLOSSARY.md). The app keeps only an
// index here: which folders are Productions and which conversation works in
// each. The conversation's own history stays in the app's data directory.

/** The conversation runtime a Production drives. Injected so tests can fake it. */
export type ProductionRuntime = {
  createConversation(workingFolder: string): Promise<{ id: string }>;
  submit(conversationId: string, requestId: string, content: string): Promise<unknown>;
};

export type StartInput = { startingPoint: "topic"; topic: string; title?: string };

/** The record a Production keeps about itself, so its folder identifies it. */
export const PRODUCTION_FILE = "production.json";
const SCHEMA = "boring-video/production@1";

const invalid = (message: string) => new ApiError(400, "PRODUCTION_INVALID", message);
const notFound = () => new ApiError(404, "PRODUCTION_NOT_FOUND", "Production not found");

export function defaultProductionsFolder() {
  return join(homedir(), "Movies", "Boring Video");
}

/** A folder name readable in Finder: date, then the title without path characters. */
function folderName(date: string, title: string) {
  const safe = title
    .replace(/[\/\\:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80)
    .trim();
  return `${date}-${safe || "Untitled"}`;
}

function briefFor(input: { title: string; topic: string; createdAt: string }) {
  return [
    `# ${input.title}`,
    "",
    "Starting Point: Topic",
    `Started: ${input.createdAt}`,
    "",
    "## Request",
    "",
    input.topic.trim(),
    "",
  ].join("\n");
}

function openMessage(title: string) {
  return [
    `$boring-video Production: "${title}"`,
    "",
    "Your working folder is this Production's folder, opened in Boring Video Studio with its existing files.",
    "Read them to recover where the Production stands, tell me in a few lines, and wait for my request.",
  ].join("\n");
}

/** The review helper the agent answers Threads with, as a ready-to-run command. */
export function reviewHelperCommand() {
  const helper = join(resolve(process.env.BORING_VIDEO_SKILLS_DIR || "resources/skills"), "boring-video", "scripts", "review.mjs");
  return `"${process.execPath}" "${helper}"`;
}

const quoteBlock = (text: string) =>
  text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

function commentMessage(artifact: ProductionArtifact, thread: Thread, body: string) {
  return [
    `[Review] Comment on ${artifact.label} (${artifact.path})`,
    `Thread: ${threadPath(thread.id)}`,
    "",
    thread.anchor ? quoteBlock(thread.anchor.quote) : "On the whole Artifact.",
    "",
    body,
    "",
    `Answer in the Thread from this Production's folder: ${reviewHelperCommand()} reply ${thread.id} "<your reply>"`,
    "Revise the Artifact if the Comment asks for a change. Only the user resolves Threads.",
  ].join("\n");
}

function replyMessage(thread: Thread, body: string) {
  return [
    `[Review] The user replied in Thread ${thread.id} on ${thread.path}`,
    `Thread: ${threadPath(thread.id)}`,
    "",
    body,
    "",
    `Answer in the Thread from this Production's folder: ${reviewHelperCommand()} reply ${thread.id} "<your reply>"`,
  ].join("\n");
}

function startMessage(title: string) {
  return [
    `$boring-video Production: "${title}"`,
    "",
    "Your working folder is this Production's folder. Keep every file for this video in it.",
    "BRIEF.md records the request and the Starting Point: a Topic. Develop the Topic first.",
    "Stop at each Review Point so I can review in Boring Video Studio.",
  ].join("\n");
}

async function writeAtomic(path: string, text: string) {
  await writeFile(`${path}.tmp`, text);
  await rename(`${path}.tmp`, path);
}

export type Productions = ReturnType<typeof openProductions>;

const processState = globalThis as typeof globalThis & { __productions?: Productions };

/** The process-wide store, driving the real Pi runtime. */
export function productions(): Productions {
  return (processState.__productions ??= openProductions({ runtime: defaultRuntime() }));
}

function defaultRuntime(): ProductionRuntime {
  return {
    async createConversation(workingFolder) {
      const [{ startup }, { loadProviders }] = await Promise.all([import("../startup"), import("../settings")]);
      const settings = loadProviders();
      const provider = settings.providers.find((p) => p.id === settings.defaultProviderId);
      if (!provider?.modelId)
        throw new ApiError(409, "PRODUCTION_NO_MODEL", "Choose a default provider and model in Settings → Providers");
      return (await startup()).createConversation({
        providerId: provider.id,
        modelId: provider.modelId,
        knowledgeBaseIds: [],
        mcpServerIds: [],
        workingFolder,
      });
    },
    async submit(conversationId, requestId, content) {
      const { startup } = await import("../startup");
      return (await (await startup()).getSession(conversationId)).submit(requestId, content);
    },
  };
}

export function openProductions(options: { runtime: ProductionRuntime }) {
  const { runtime } = options;
  const directory = resolve(process.env.DATA_DIR || "data");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, "productions.sqlite");
  const db = new DatabaseSync(file);
  chmodSync(file, 0o600);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL");
  db.exec(`CREATE TABLE IF NOT EXISTS productions (
    id TEXT PRIMARY KEY,
    folder TEXT NOT NULL UNIQUE,
    conversation_id TEXT,
    created_at TEXT NOT NULL
  )`);
  db.exec("CREATE TABLE IF NOT EXISTS production_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");

  // conversation_id is empty for a Production found again from its folder
  // after the index was lost; opening it starts a new conversation.
  type Row = { id: string; folder: string; conversation_id: string | null; created_at: string };

  async function summary(row: Row): Promise<ProductionSummary> {
    const record = await readFile(join(row.folder, PRODUCTION_FILE), "utf8")
      .then((text) => JSON.parse(text) as { title?: unknown; startingPoint?: unknown })
      .catch(() => ({}) as { title?: unknown; startingPoint?: unknown });
    return {
      id: row.id,
      title: typeof record.title === "string" && record.title ? record.title : row.folder.split("/").pop()!,
      startingPoint: record.startingPoint === "topic" || record.startingPoint === "article" ? (record.startingPoint as StartingPoint) : undefined,
      folder: row.folder,
      ...(row.conversation_id ? { conversationId: row.conversation_id } : {}),
      createdAt: row.created_at,
    };
  }

  /** Index any Production under the Productions folder that the index does not know. */
  async function rediscover(root: string) {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const folder = join(root, entry.name);
      const record = await readFile(join(folder, PRODUCTION_FILE), "utf8")
        .then((text) => JSON.parse(text) as { schema?: unknown; createdAt?: unknown })
        .catch(() => undefined);
      if (record?.schema !== SCHEMA) continue;
      db.prepare("INSERT OR IGNORE INTO productions(id, folder, conversation_id, created_at) VALUES(?,?,NULL,?)").run(
        randomUUID(),
        folder,
        typeof record.createdAt === "string" ? record.createdAt : new Date().toISOString(),
      );
    }
  }

  function row(id: string) {
    const found = db.prepare("SELECT * FROM productions WHERE id=?").get(id) as Row | undefined;
    if (!found) throw notFound();
    return found;
  }

  return {
    productionsFolder(): string {
      const found = db.prepare("SELECT value FROM production_settings WHERE key='folder'").get() as
        | { value: string }
        | undefined;
      return found?.value ?? defaultProductionsFolder();
    },

    setProductionsFolder(folder: string) {
      if (typeof folder !== "string" || !isAbsolute(folder.trim())) throw invalid("Choose an absolute folder path");
      db.prepare(
        "INSERT INTO production_settings(key, value) VALUES('folder', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(resolve(folder.trim()));
      return this.productionsFolder();
    },

    async start(input: StartInput): Promise<ProductionSummary> {
      if (input.startingPoint !== "topic") throw invalid("Unknown Starting Point");
      const topic = typeof input.topic === "string" ? input.topic.trim() : "";
      if (!topic) throw invalid("Describe the Topic");
      if (topic.length > 20000) throw invalid("Keep the Topic under 20,000 characters");
      const title = (input.title?.trim() || topic.split("\n")[0]).slice(0, 120).trim();
      const createdAt = new Date().toISOString();
      const root = this.productionsFolder();
      await mkdir(root, { recursive: true });
      // Never reuse a folder: add a counter until the name is free.
      let folder = "";
      for (let n = 1; ; n++) {
        const base = folderName(createdAt.slice(0, 10), title);
        const candidate = join(root, n === 1 ? base : `${base}-${n}`);
        try {
          await mkdir(candidate);
          folder = candidate;
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST" || n > 999) throw error;
        }
      }
      await writeAtomic(
        join(folder, PRODUCTION_FILE),
        JSON.stringify({ schema: SCHEMA, title, startingPoint: "topic", createdAt }, null, 2) + "\n",
      );
      await writeAtomic(join(folder, "BRIEF.md"), briefFor({ title, topic, createdAt }));
      const conversation = await runtime.createConversation(folder);
      const id = randomUUID();
      db.prepare("INSERT INTO productions(id, folder, conversation_id, created_at) VALUES(?,?,?,?)").run(
        id,
        folder,
        conversation.id,
        createdAt,
      );
      await runtime.submit(conversation.id, `production-start-${id}`, startMessage(title));
      return summary(row(id));
    },

    /** Make a folder a Production, or return the one it already is, with a conversation working in it. */
    async open(input: string): Promise<{ production: ProductionSummary; created: boolean }> {
      if (typeof input !== "string" || !isAbsolute(input.trim())) throw invalid("Choose an absolute folder path");
      const folder = resolve(input.trim());
      const info = await stat(folder).catch(() => undefined);
      if (!info?.isDirectory()) throw invalid(`Folder not found: ${folder}`);
      const existing = db.prepare("SELECT * FROM productions WHERE folder=?").get(folder) as Row | undefined;
      if (existing?.conversation_id) return { production: await summary(existing), created: false };
      const id = existing?.id ?? randomUUID();
      const conversation = await runtime.createConversation(folder);
      if (existing) db.prepare("UPDATE productions SET conversation_id=? WHERE id=?").run(conversation.id, id);
      else
        db.prepare("INSERT INTO productions(id, folder, conversation_id, created_at) VALUES(?,?,?,?)").run(
          id,
          folder,
          conversation.id,
          new Date().toISOString(),
        );
      const production = await summary(row(id));
      await runtime.submit(conversation.id, `production-open-${conversation.id}`, openMessage(production.title));
      return { production, created: !existing };
    },

    async list(): Promise<ProductionSummary[]> {
      await rediscover(this.productionsFolder());
      const rows = db.prepare("SELECT * FROM productions ORDER BY created_at DESC, id").all() as Row[];
      return Promise.all(rows.map(summary));
    },

    async get(id: string): Promise<ProductionSummary> {
      return summary(row(id));
    },

    /** The Production's Artifacts, as the skill package declares them. */
    async artifacts(id: string): Promise<ProductionArtifacts> {
      const production = await summary(row(id));
      const declaration = await loadDeclaration();
      return {
        reviewPoints: declaration.reviewPoints,
        artifacts: await listArtifacts(production.folder, production.startingPoint, declaration),
      };
    },

    /** The real path of a file inside the Production folder, for viewing and Export. */
    async file(id: string, relative: string) {
      return resolveInside(row(id).folder, relative);
    },

    /** The Production's Threads, oldest first, optionally for one Artifact. */
    async threads(id: string, artifactId?: string): Promise<Thread[]> {
      const folder = row(id).folder;
      const all = await readThreads(folder);
      const threads = artifactId ? all.filter((thread) => thread.artifactId === artifactId) : all;
      // Place each anchored Thread in its Artifact as it is now, or mark it Outdated.
      const texts = new Map<string, Promise<string | undefined>>();
      const textOf = (path: string) => {
        if (!texts.has(path))
          texts.set(path, resolveInside(folder, path).then((file) => readFile(file, "utf8")).catch(() => undefined));
        return texts.get(path)!;
      };
      return Promise.all(
        threads.map(async (thread) => {
          if (!thread.anchor) return { ...thread, outdated: false };
          const text = await textOf(thread.path);
          const at = text === undefined ? undefined : locate(text, thread.anchor);
          return at ? { ...thread, outdated: false, at } : { ...thread, outdated: true };
        }),
      );
    },

    /** Start a Thread with the user's Comment and send it to the agent on its own. */
    async comment(id: string, input: { artifactId: string; body: string; anchor?: TextAnchor }): Promise<Thread> {
      const production = await summary(row(id));
      const body = typeof input.body === "string" ? input.body.trim() : "";
      if (!body) throw invalid("Write the Comment");
      if (body.length > 20000) throw invalid("Keep the Comment under 20,000 characters");
      const { artifacts } = await this.artifacts(id);
      const artifact = artifacts.find((a) => a.id === input.artifactId);
      if (!artifact) throw new ApiError(404, "PRODUCTION_NOT_FOUND", "Artifact not found");
      let anchor: TextAnchor | undefined;
      if (input.anchor !== undefined) {
        const { quote, prefix = "", suffix = "" } = input.anchor ?? ({} as TextAnchor);
        if (typeof quote !== "string" || !quote.trim() || quote.length > 5000) throw invalid("Select the words to comment on");
        if (typeof prefix !== "string" || typeof suffix !== "string" || prefix.length > 500 || suffix.length > 500)
          throw invalid("Invalid Anchor");
        if (artifact.kind !== "text") throw invalid("Only text Artifacts take word Anchors");
        const text = await readFile(join(production.folder, artifact.path), "utf8");
        if (!locate(text, { quote, prefix, suffix }))
          throw new ApiError(409, "PRODUCTION_STALE", "Those words are no longer in the Artifact; reload it and select again");
        anchor = { quote, prefix, suffix };
      }
      const now = new Date().toISOString();
      const thread: Thread = {
        id: newThreadId(),
        artifactId: artifact.id,
        path: artifact.path,
        status: "open",
        ...(anchor ? { anchor } : {}),
        version: artifact.digest,
        createdAt: now,
        comments: [{ author: "user", at: now, body }],
      };
      await writeThread(production.folder, thread);
      if (production.conversationId)
        await runtime.submit(production.conversationId, `thread-${thread.id}`, commentMessage(artifact, thread, body));
      return thread;
    },

    /** The user's reply (sent to the agent), or their resolving or reopening a Thread. */
    async act(id: string, threadId: string, action: { op: "reply"; body: string } | { op: "resolve" | "reopen" }): Promise<Thread> {
      const production = await summary(row(id));
      const thread = (await readThreads(production.folder)).find((t) => t.id === threadId);
      if (!thread) throw new ApiError(404, "PRODUCTION_NOT_FOUND", "Thread not found");
      if (action.op === "reply") {
        const body = typeof action.body === "string" ? action.body.trim() : "";
        if (!body) throw invalid("Write the reply");
        if (body.length > 20000) throw invalid("Keep the reply under 20,000 characters");
        const at = new Date().toISOString();
        thread.comments.push({ author: "user", at, body });
        await writeThread(production.folder, thread);
        if (production.conversationId)
          await runtime.submit(production.conversationId, `thread-${thread.id}-${at}`, replyMessage(thread, body));
      } else if (action.op === "resolve" || action.op === "reopen") {
        thread.status = action.op === "resolve" ? "resolved" : "open";
        await writeThread(production.folder, thread);
      } else throw invalid("Unknown action");
      return thread;
    },

    close() {
      if (db.isOpen) db.close();
    },
  };
}
