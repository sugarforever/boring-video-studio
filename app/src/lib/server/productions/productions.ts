import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { ApiError } from "$lib/server/errors";
import { resolveInside } from "$lib/server/cut/files";
import {
  VERDICT_LABELS,
  type ArticleImport,
  type ArtifactChanges,
  type DraftComment,
  type ProductionArtifact,
  type ProductionArtifacts,
  type ProductionSummary,
  type Review,
  type StartingPoint,
  type TextAnchor,
  type GateState,
  type ReviewRequest,
  type Thread,
  type Verdict,
} from "$lib/productions";
import { locate } from "$lib/anchors";
import { diffHunks } from "$lib/diff";
import { MANIFEST, gateReady, keepVersion, readVersion, gateStates, newDraftId, newReviewId, readManifest, readRequests, writeManifest } from "./review";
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

function articleStartMessage(title: string, path: string, choice: ArticleImport) {
  const instructions =
    choice === "use-as-is"
      ? "I chose Use as is. Keep the approved Article verbatim and continue to Narration via the Storyline. Raise a Review Request for the Narration and wait there."
      : `I chose Adapt first. Read the Article and adapt it for video in place while preserving its claims. Then raise a Review Request for the Article with ${reviewHelperCommand()} request article and wait for Approval before writing the Storyline and Narration.`;
  return [
    `$boring-video Production: "${title}"`,
    "",
    "Your working folder is this Production's folder. Keep every file for this video in it.",
    `My Article is in ${path}. It is the content master: ground every later claim in the Article.`,
    instructions,
    "Read BRIEF.md and the Article import reference in the boring-video skill, then stop at each Review Point.",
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

const VERDICT_INSTRUCTIONS: Record<Verdict, string> = {
  approve:
    "The user approved these Artifacts as reviewed. Boring Video Studio recorded the Approval; never write approvals yourself. Apply any small notes below and reply in their Threads.",
  request_changes:
    "Revise these Artifacts to address every Comment and the summary, reply in each Thread, then stop for review again.",
  comment: "Comments only, with no Verdict: reply in each Thread, and revise only where a Comment asks for it.",
};

/** One line per Review Point: passed, or what still holds it back. */
export function gateSummary(gates: GateState[], labels: Record<string, string>) {
  return gates.map((gate) => {
    if (gate.passed) return `- ${gate.label}: passed`;
    const waiting = [
      ...gate.missing.map((id) => `${labels[id] ?? id} (missing)`),
      ...gate.artifacts
        .filter((a) => a.approval !== "current")
        .map((a) => `${labels[a.id] ?? a.id} (${a.approval === "stale" ? "Approval Stale" : "not approved"})`),
    ];
    return `- ${gate.label}: closed${waiting.length ? `, waiting for ${waiting.join(", ")}` : ""}`;
  });
}

function reviewMessage(
  review: Review,
  artifacts: ProductionArtifact[],
  threads: Thread[],
  context: { gates: GateState[]; answers: ReviewRequest[]; labels: Record<string, string> },
) {
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const lines = [
    `[Review] ${VERDICT_LABELS[review.verdict]}: ${count(threads.length, "Comment")} on ${count(artifacts.length, "Artifact")}`,
    "",
  ];
  if (review.summary) lines.push("Summary:", quoteBlock(review.summary), "");
  for (const artifact of artifacts) {
    lines.push(`## ${artifact.label} (${artifact.path})`, "");
    const on = threads.filter((t) => t.artifactId === artifact.id);
    if (!on.length) lines.push("No Comments.", "");
    for (const thread of on)
      lines.push(
        `Thread: ${threadPath(thread.id)}`,
        thread.anchor ? quoteBlock(thread.anchor.quote) : "On the whole Artifact.",
        "",
        thread.comments[0].body,
        "",
      );
  }
  for (const request of context.answers) lines.push(`This Review answers Review Request ${request.id}.`);
  lines.push(
    "",
    "Gates (move past a Review Point for the first time only when it has passed; Revisions are always allowed):",
    ...gateSummary(context.gates, context.labels),
    "",
    VERDICT_INSTRUCTIONS[review.verdict],
  );
  if (threads.length)
    lines.push(`Answer in each Thread from this Production's folder: ${reviewHelperCommand()} reply <thread-id> "<your reply>"`);
  lines.push(`The Review is recorded in ${MANIFEST}.`);
  return lines.join("\n");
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
  // The user's pending Review lives here, outside the Production folder, so the
  // agent (whose working folder that is) never acts on unsent feedback.
  db.exec(`CREATE TABLE IF NOT EXISTS draft_comments (
    id TEXT PRIMARY KEY,
    production_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    path TEXT NOT NULL,
    body TEXT NOT NULL,
    anchor TEXT,
    version TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  // The version each Draft Comment was written against, so the Reviewed
  // Version can be kept even if the agent revises the file before submission.
  db.exec(`CREATE TABLE IF NOT EXISTS draft_versions (
    production_id TEXT NOT NULL,
    digest TEXT NOT NULL,
    content TEXT NOT NULL,
    PRIMARY KEY (production_id, digest)
  )`);
  /** Forget draft versions no Draft Comment points at any more. */
  const pruneDraftVersions = (productionId: string) =>
    db
      .prepare("DELETE FROM draft_versions WHERE production_id=? AND digest NOT IN (SELECT version FROM draft_comments WHERE production_id=?)")
      .run(productionId, productionId);
  type DraftRow = { id: string; artifact_id: string; path: string; body: string; anchor: string | null; version: string; created_at: string };
  const draftsOf = (productionId: string): DraftComment[] =>
    (db.prepare("SELECT * FROM draft_comments WHERE production_id=? ORDER BY rowid").all(productionId) as DraftRow[]).map((d) => ({
      id: d.id,
      artifactId: d.artifact_id,
      path: d.path,
      body: d.body,
      ...(d.anchor ? { anchor: JSON.parse(d.anchor) as TextAnchor } : {}),
      version: d.version,
      createdAt: d.created_at,
    }));

  // One writer at a time per Production folder for the review manifest.
  const locks = new Map<string, Promise<unknown>>();
  function exclusive<T>(folder: string, work: () => Promise<T>): Promise<T> {
    const next = (locks.get(folder) ?? Promise.resolve()).catch(() => {}).then(work);
    locks.set(folder, next);
    return next;
  }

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

  /** The Artifacts in a Production folder, each with where its review stands. */
  async function catalog(production: ProductionSummary): Promise<ProductionArtifacts> {
    const declaration = await loadDeclaration();
    const manifest = await readManifest(production.folder);
    const artifacts = await listArtifacts(production.folder, production.startingPoint, declaration);
    return {
      reviewPoints: declaration.reviewPoints,
      gates: gateStates(declaration, production.startingPoint, artifacts, manifest),
      artifacts: artifacts.map((artifact) => {
        const reviewed = manifest.reviewed[artifact.id];
        const approval = manifest.approvals[artifact.id];
        return {
          ...artifact,
          review: {
            ...(reviewed ? { reviewedVersion: reviewed.digest } : {}),
            // Step 1: Stale when the Artifact's own content changed.
            ...(approval ? { approval: { at: approval.approvedAt, stale: approval.digest !== artifact.digest } } : {}),
          },
        };
      }),
    };
  }

  /** Check a Comment (sent alone or kept as a Draft Comment) against the Artifact it points at. */
  async function checkComment(production: ProductionSummary, input: { artifactId: string; body: string; anchor?: TextAnchor }) {
    const body = typeof input.body === "string" ? input.body.trim() : "";
    if (!body) throw invalid("Write the Comment");
    if (body.length > 20000) throw invalid("Keep the Comment under 20,000 characters");
    const { artifacts } = await catalog(production);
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
    return { artifact, body, anchor };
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
        await writeAtomic(join(folder, "BRIEF.md"), [
          `# ${title}`,
          "",
          "Starting Point: Article",
          `Started: ${createdAt}`,
          "",
          `Article: ${path}`,
          `Import choice: ${input.articleImport === "use-as-is" ? "Use as is" : "Adapt first"}`,
          "",
        ].join("\n"));
        message = articleStartMessage(title, path, input.articleImport);
      } else {
        await writeAtomic(join(folder, "BRIEF.md"), briefFor({ title, topic: input.topic, createdAt }));
        message = startMessage(title);
      }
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
      await rediscover(this.productionsFolder());
      const rows = db.prepare("SELECT * FROM productions ORDER BY created_at DESC, id").all() as Row[];
      return Promise.all(rows.map(summary));
    },

    async get(id: string): Promise<ProductionSummary> {
      return summary(row(id));
    },

    /** The Production's Artifacts, as the skill package declares them. */
    async artifacts(id: string): Promise<ProductionArtifacts> {
      return catalog(await summary(row(id)));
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

    /**
     * What changed in an Artifact since the user's Reviewed Version: the line
     * difference, and the open Threads the Revision addressed.
     */
    async changes(id: string, artifactId: string): Promise<ArtifactChanges> {
      const production = await summary(row(id));
      const { artifacts } = await catalog(production);
      const artifact = artifacts.find((a) => a.id === artifactId);
      if (!artifact) throw new ApiError(404, "PRODUCTION_NOT_FOUND", "Artifact not found");
      const reviewed = (await readManifest(production.folder)).reviewed[artifact.id];
      if (!reviewed) return { changed: false, hunks: [], addressed: [] };
      const changed = reviewed.digest !== artifact.digest;
      const before = artifact.kind === "text" ? await readVersion(production.folder, artifact.path, reviewed.digest) : undefined;
      const now = changed && before !== undefined ? await readFile(join(production.folder, artifact.path), "utf8").catch(() => undefined) : undefined;
      // A Thread is addressed when the agent replied since the Review, or its
      // words, there in the Reviewed Version, are gone now.
      const addressed: ArtifactChanges["addressed"] = [];
      for (const thread of await this.threads(id, artifact.id)) {
        if (thread.status !== "open") continue;
        const replied = thread.comments.some((c) => c.author === "agent" && c.at > reviewed.at);
        const outdated = !!thread.outdated && (before === undefined || !!(thread.anchor && locate(before, thread.anchor)));
        if (replied || outdated) addressed.push({ threadId: thread.id, replied, outdated });
      }
      return {
        reviewedVersion: reviewed,
        current: artifact.digest,
        changed,
        kept: before !== undefined,
        hunks: changed && before !== undefined && now !== undefined ? diffHunks(before, now) : [],
        addressed,
      };
    },

    /** Start a Thread with the user's Comment and send it to the agent on its own. */
    async comment(id: string, input: { artifactId: string; body: string; anchor?: TextAnchor }): Promise<Thread> {
      const production = await summary(row(id));
      const { artifact, body, anchor } = await checkComment(production, input);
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

    /** Everything waiting on the user: Review Requests no submitted Review has answered yet. */
    async inbox(id: string): Promise<{ requests: ReviewRequest[] }> {
      const production = await summary(row(id));
      const manifest = await readManifest(production.folder);
      return { requests: (await readRequests(production.folder)).filter((request) => !manifest.answered[request.id]) };
    },

    /** The user's pending Review (Draft Comments) and the submitted Reviews, newest last. */
    async review(id: string): Promise<{ drafts: DraftComment[]; reviews: Review[] }> {
      const production = await summary(row(id));
      return { drafts: draftsOf(id), reviews: (await readManifest(production.folder)).reviews };
    },

    /** Keep a Comment in the pending Review. Nothing reaches the agent or the Production folder. */
    async draft(id: string, input: { artifactId: string; body: string; anchor?: TextAnchor }): Promise<DraftComment> {
      const production = await summary(row(id));
      const { artifact, body, anchor } = await checkComment(production, input);
      const draft: DraftComment = {
        id: newDraftId(),
        artifactId: artifact.id,
        path: artifact.path,
        body,
        ...(anchor ? { anchor } : {}),
        version: artifact.digest,
        createdAt: new Date().toISOString(),
      };
      db.prepare(
        "INSERT INTO draft_comments(id, production_id, artifact_id, path, body, anchor, version, created_at) VALUES(?,?,?,?,?,?,?,?)",
      ).run(draft.id, id, draft.artifactId, draft.path, draft.body, anchor ? JSON.stringify(anchor) : null, draft.version, draft.createdAt);
      if (artifact.kind === "text") {
        const content = await readFile(join(production.folder, artifact.path), "utf8").catch(() => undefined);
        if (content !== undefined && sha256(content) === artifact.digest)
          db.prepare("INSERT OR IGNORE INTO draft_versions(production_id, digest, content) VALUES(?,?,?)").run(id, artifact.digest, content);
      }
      return draft;
    },

    /** Discard one Draft Comment, or the whole pending Review when draftId is omitted. */
    discard(id: string, draftId?: string) {
      row(id);
      if (draftId === undefined) {
        db.prepare("DELETE FROM draft_comments WHERE production_id=?").run(id);
        pruneDraftVersions(id);
        return;
      }
      const { changes } = db.prepare("DELETE FROM draft_comments WHERE production_id=? AND id=?").run(id, draftId);
      if (!changes) throw new ApiError(404, "PRODUCTION_NOT_FOUND", "Draft Comment not found");
      pruneDraftVersions(id);
    },

    /**
     * Submit the pending Review with one Verdict: its Draft Comments become
     * Threads, the Review is recorded in the review manifest, and the agent gets
     * one message. Approve records an Approval for each Artifact covered, bound
     * to the version the user reviewed; nothing else creates an Approval.
     */
    async submit(
      id: string,
      input: { verdict: unknown; summary?: unknown; artifacts?: unknown },
    ): Promise<Review> {
      const production = await summary(row(id));
      const verdict = input.verdict;
      if (verdict !== "approve" && verdict !== "request_changes" && verdict !== "comment")
        throw invalid("Choose a Verdict: Approve, Request Changes or Comment only");
      if (input.summary !== undefined && typeof input.summary !== "string") throw invalid("Invalid summary");
      const summaryText = (input.summary as string | undefined)?.trim() ?? "";
      if (summaryText.length > 20000) throw invalid("Keep the summary under 20,000 characters");
      const named = input.artifacts ?? [];
      if (
        !Array.isArray(named) ||
        !named.every((a) => typeof a === "object" && a !== null && typeof a.id === "string" && typeof a.digest === "string")
      )
        throw invalid("Invalid Artifacts");

      return exclusive(production.folder, async () => {
        const drafts = draftsOf(id);
        const declaration = await loadDeclaration();
        const { artifacts } = await catalog(production);
        // What the Review covers: the Artifacts the user named, with the
        // version they saw, then any other Artifact a Draft Comment is on.
        const covered = new Map<string, { artifact: ProductionArtifact; digest: string }>();
        for (const { id: artifactId, digest } of named as { id: string; digest: string }[]) {
          const artifact = artifacts.find((a) => a.id === artifactId);
          if (!artifact) throw new ApiError(404, "PRODUCTION_NOT_FOUND", `Artifact not found: ${artifactId}`);
          covered.set(artifactId, { artifact, digest });
        }
        for (const draft of drafts) {
          if (covered.has(draft.artifactId)) continue;
          const artifact = artifacts.find((a) => a.id === draft.artifactId);
          if (!artifact) throw new ApiError(404, "PRODUCTION_NOT_FOUND", `Artifact not found: ${draft.artifactId}`);
          covered.set(draft.artifactId, { artifact, digest: draft.version });
        }
        if (!covered.size) throw invalid("Choose what this Review covers");
        if (verdict !== "approve" && !drafts.length && !summaryText)
          throw invalid("Add a Comment or a summary, or Approve");
        if (verdict === "approve")
          for (const { artifact, digest } of covered.values())
            if (digest !== artifact.digest)
              throw new ApiError(409, "PRODUCTION_STALE", `${artifact.label} changed since you reviewed it; reload it before approving`);

        const manifest = await readManifest(production.folder);
        const now = new Date().toISOString();
        const threads: Thread[] = [];
        // Threads keep the order the Draft Comments were written in: each is
        // created when its Comment was written, strictly after the one before.
        let last = 0;
        for (const draft of drafts) {
          last = Math.max(Date.parse(draft.createdAt) || 0, last + 1);
          const thread: Thread = {
            id: newThreadId(),
            artifactId: draft.artifactId,
            path: draft.path,
            status: "open",
            ...(draft.anchor ? { anchor: draft.anchor } : {}),
            version: draft.version,
            createdAt: new Date(last).toISOString(),
            comments: [{ author: "user", at: now, body: draft.body }],
          };
          await writeThread(production.folder, thread);
          threads.push(thread);
        }
        const review: Review = {
          id: newReviewId(),
          verdict,
          ...(summaryText ? { summary: summaryText } : {}),
          artifacts: [...covered.values()].map(({ artifact, digest }) => ({ id: artifact.id, path: artifact.path, digest })),
          threads: threads.map((t) => t.id),
          submittedAt: now,
        };
        manifest.reviews.push(review);
        for (const { artifact, digest } of covered.values()) {
          manifest.reviewed[artifact.id] = { digest, at: now, reviewId: review.id };
          if (verdict !== "approve") continue;
          const inputs: Record<string, string> = {};
          for (const other of artifacts) if (artifact.inputs.includes(other.declaredId)) inputs[other.id] = other.digest;
          manifest.approvals[artifact.id] = { digest, inputs, approvedAt: now, reviewId: review.id };
        }
        // A Review Point passes for the first time once all of it is approved as it is now.
        const gates = gateStates(declaration, production.startingPoint, artifacts, manifest);
        for (const gate of Object.values(gates))
          if (!gate.passed && gateReady(gate)) {
            manifest.gates[gate.id] = { passedAt: now, reviewId: review.id };
            Object.assign(gate, { passed: true, passedAt: now });
          }
        // A Review Request is answered once every Artifact it names has been
        // reviewed since it was raised, in this Review or earlier ones.
        const answers = (await readRequests(production.folder)).filter(
          (request) =>
            !manifest.answered[request.id] &&
            request.artifacts.some((a) => covered.has(a.id)) &&
            request.artifacts.every((a) => (manifest.reviewed[a.id]?.at ?? "") >= request.createdAt),
        );
        for (const request of answers) manifest.answered[request.id] = { reviewId: review.id, at: now };
        // Keep each text Artifact's Reviewed Version, to show what changes after it.
        for (const { artifact, digest } of covered.values()) {
          if (artifact.kind !== "text") continue;
          const content =
            digest === artifact.digest
              ? await readFile(join(production.folder, artifact.path), "utf8").catch(() => undefined)
              : (db.prepare("SELECT content FROM draft_versions WHERE production_id=? AND digest=?").get(id, digest) as { content: string } | undefined)
                  ?.content;
          if (content !== undefined) await keepVersion(production.folder, artifact.path, digest, content);
        }
        await writeManifest(production.folder, manifest);
        db.prepare(`DELETE FROM draft_comments WHERE production_id=? AND id IN (${drafts.map(() => "?").join(",") || "NULL"})`).run(
          id,
          ...drafts.map((d) => d.id),
        );
        pruneDraftVersions(id);
        if (production.conversationId)
          await runtime.submit(
            production.conversationId,
            `review-${review.id}`,
            reviewMessage(review, [...covered.values()].map((c) => c.artifact), threads, {
              gates: Object.values(gates),
              answers,
              labels: {
                ...Object.fromEntries(declaration.artifacts.map((d) => [d.id, d.label])),
                ...Object.fromEntries(artifacts.map((a) => [a.id, a.label])),
              },
            }),
          );
        return review;
      });
    },

    close() {
      if (db.isOpen) db.close();
    },
  };
}
