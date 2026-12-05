import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { mkdir, readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { ApiError } from "$lib/server/errors";
import { writeAtomic } from "$lib/server/shared/atomic";
import { resolveInside } from "$lib/server/shared/files";
import type { ArticleImport, ProductionArtifacts, ProductionSummary, StartingPoint } from "$lib/productions";
import { loadDeclaration } from "./artifacts";
import { preferenceSpeech, writeBriefSpeech } from "$lib/server/speech/brief";
import { chooseProductionVoice, productionVoice } from "./voice";
import { catalog } from "./catalog";
import { readManifest, writeManifest } from "./review";
import { articleBrief, articleStartMessage, openMessage, topicBrief, topicStartMessage } from "./messages";
import type { ProductionRuntime } from "./productions";

// Which folders are Productions and which conversation works in each: the
// app's index, kept in SQLite. Starting a Production creates its folder,
// opening one adopts an existing folder, and listing finds Productions again
// from their folders when the index lost them.

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export type StartInput = (
  | { startingPoint: "topic"; topic: string }
  | { startingPoint: "article"; article: string; articleImport: ArticleImport }
) & { title?: string };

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

export function openRegistry(db: DatabaseSync, runtime: ProductionRuntime) {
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

  function productionsFolder(): string {
    const found = db.prepare("SELECT value FROM production_settings WHERE key='folder'").get() as { value: string } | undefined;
    return found?.value ?? defaultProductionsFolder();
  }

  /** The Production with this id, as it describes itself. */
  const production = (id: string) => summary(row(id));

  return {
    production,
    /** The Production's folder; throws when there is no such Production. */
    folderOf: (id: string) => row(id).folder,
    productionsFolder,

    setProductionsFolder(folder: string) {
      if (typeof folder !== "string" || !isAbsolute(folder.trim())) throw invalid("Choose an absolute folder path");
      db.prepare(
        "INSERT INTO production_settings(key, value) VALUES('folder', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(resolve(folder.trim()));
      return productionsFolder();
    },

    async start(input: StartInput): Promise<ProductionSummary> {
      let defaultTitle: string;
      const topic = input.startingPoint === "topic" ? input.topic.trim() : undefined;
      if (input.startingPoint === "article") {
        if (!input.article.trim()) throw invalid("Paste an Article or choose a Markdown file");
        const text = input.article.trimStart();
        const heading = text.match(/^#{1,6}[ \t]+(.+)$/m)?.[1];
        const firstLine = text.split(/\r?\n/, 1)[0].trim();
        defaultTitle = heading ?? (firstLine === "---" ? "Imported Article" : firstLine);
      } else {
        if (!topic) throw invalid("Describe the Topic");
        if (topic.length > 20000) throw invalid("Keep the Topic under 20,000 characters");
        defaultTitle = topic.split("\n", 1)[0];
      }
      const title = (input.title?.trim() || defaultTitle).trim().slice(0, 120).trim();
      const article = input.startingPoint === "article"
        ? (await loadDeclaration()).artifacts.find((entry) => entry.id === "article" && entry.startingPoints.includes("article"))
        : undefined;
      if (input.startingPoint === "article" && !article)
        throw new ApiError(500, "PRODUCTION_DECLARATION", "Missing declaration for the Article Starting Point");
      const createdAt = new Date().toISOString();
      const root = productionsFolder();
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
      const record = { schema: SCHEMA, title, startingPoint: input.startingPoint, createdAt };
      let message: string;
      if (input.startingPoint === "article") {
        const { id, path } = article!;
        const destination = join(folder, path);
        await mkdir(dirname(destination), { recursive: true });
        await writeAtomic(destination, input.article);
        if (input.articleImport === "use-as-is") {
          const manifest = await readManifest(folder);
          manifest.approvals[id] = {
            digest: sha256(input.article),
            inputs: {},
            approvedAt: createdAt,
            source: "user-provided",
          };
          await writeManifest(folder, manifest);
        }
        await writeAtomic(join(folder, "BRIEF.md"), articleBrief({ title, createdAt, path, choice: input.articleImport }));
        message = articleStartMessage(title, path, input.articleImport);
      } else {
        await writeAtomic(join(folder, "BRIEF.md"), topicBrief({ title, topic: input.topic, createdAt }));
        message = topicStartMessage(title);
      }
      // The Production adopts the Speech Preference as it stands now; changing it later leaves this Production alone.
      await writeBriefSpeech(folder, preferenceSpeech());
      await writeAtomic(
        join(folder, PRODUCTION_FILE),
        JSON.stringify(input.startingPoint === "article" ? { ...record, articleImport: input.articleImport } : record, null, 2) + "\n",
      );
      const conversation = await runtime.createConversation(folder);
      const id = randomUUID();
      db.prepare("INSERT INTO productions(id, folder, conversation_id, created_at) VALUES(?,?,?,?)").run(
        id,
        folder,
        conversation.id,
        createdAt,
      );
      await runtime.submit(conversation.id, `production-start-${id}`, message);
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
      await rediscover(productionsFolder());
      const rows = db.prepare("SELECT * FROM productions ORDER BY created_at DESC, id").all() as Row[];
      return Promise.all(rows.map(summary));
    },

    async get(id: string): Promise<ProductionSummary> {
      return summary(row(id));
    },

    /** The Production's Artifacts, as the skill package declares them. */
    async artifacts(id: string): Promise<ProductionArtifacts> {
      return catalog(await production(id));
    },

    /** The real path of a file inside the Production folder, for viewing and Export. */
    async file(id: string, relative: string) {
      return resolveInside(row(id).folder, relative);
    },

    /** The Voice this Production uses, recorded in its Brief. */
    async voice(id: string) {
      return productionVoice(row(id).folder, await loadDeclaration());
    },

    /** Choose a Voice for this Production, or adopt the Speech Preference again. */
    async chooseVoice(id: string, input: unknown) {
      return chooseProductionVoice(row(id).folder, await loadDeclaration(), input);
    },

  };
}

export type Registry = ReturnType<typeof openRegistry>;
