import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { stat, writeFile, rename } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import {
  ASPECT_RATIOS,
  CUT_PROJECT_FILE,
  initialProject,
  type AspectRatio,
  type CutReview,
  type CutSessionDetail,
  type CutSessionSummary,
  type CutSource,
} from "$lib/cut/manifest";
import { ApiError } from "$lib/server/errors";
import { isMediaPath, resolveInside } from "./files";
import { readProject } from "./project";

// A cut session ties one 剪辑仔 project to the Pi conversation that edits it.
// The conversation runs the video-cut skill in its own workspace; the project
// folder is `cut/` inside that workspace, so the agent and the app see the same
// files. The app keeps its own records here: the user's sources and every review
// decision, each bound to the version of the scene it was made on.

/** The conversation runtime a cut session drives. Injected so tests can fake it. */
export type CutRuntime = {
  createConversation(): Promise<{ id: string }>;
  submit(conversationId: string, requestId: string, content: string): Promise<unknown>;
};

export type CreateCutInput = {
  title?: string;
  brief: string;
  aspectRatio?: AspectRatio;
  sources?: string[];
  length?: string;
};

export type CutAction =
  | { op: "review"; sceneId: string; decision: "approve" | "revise"; notes?: string }
  | { op: "export"; kind: "review" | "final" }
  | { op: "continue" };

const invalid = (message: string) => new ApiError(400, "CUT_INVALID", message);
const notFound = () => new ApiError(404, "CUT_NOT_FOUND", "Cut project not found");

/** Where the runtime keeps a conversation's working directory (see runtime/session.ts). */
export function conversationWorkspace(conversationId: string) {
  return resolve(process.env.DATA_DIR || "data", "sessions", "workspaces", conversationId);
}

export function projectFolder(conversationId: string) {
  return join(conversationWorkspace(conversationId), "cut");
}

function intakeMessage(input: { title: string; brief: string; aspectRatio: AspectRatio; sources: CutSource[]; length?: string }) {
  const { width, height } = ASPECT_RATIOS[input.aspectRatio];
  return [
    `$video-cut 剪辑仔 project: "${input.title}"`,
    "",
    `The project folder is ./cut (already created, with a starter ${CUT_PROJECT_FILE}). Keep every file for this cut in it, and keep ./cut/${CUT_PROJECT_FILE} current at each stage as the video-cut skill's cut-project contract describes. Boring Video Studio shows the theme, scenes and exports from that file.`,
    `Write narration, extracts and visuals into ${CUT_PROJECT_FILE} and render NARRATION.md and CUTLIST.md from it with cut_project.py; never edit those two files by hand.`,
    "",
    "Brief:",
    input.brief.trim(),
    "",
    `Format: ${input.aspectRatio} (${width}×${height}), 30 fps.`,
    ...(input.length?.trim() ? [`Target length: ${input.length.trim()}.`] : []),
    "",
    input.sources.length ? "Sources:" : "Sources: none yet; ask me for footage before planning the cut.",
    ...input.sources.map((source) => `- [${source.id}] ${source.location}`),
    "",
    "Work through the stages and stop at each review checkpoint so I can review the theme and scenes in the app.",
  ].join("\n");
}

function reviewMessage(sceneId: string, title: string, decision: "approve" | "revise", notes: string) {
  if (decision === "approve")
    return [
      `[剪辑仔 review] Scene ${sceneId} "${title}": approved.`,
      `Set its status to "approved" in ./cut/${CUT_PROJECT_FILE}.${notes ? `\nNotes: ${notes}` : ""}`,
    ].join("\n");
  return [
    `[剪辑仔 review] Scene ${sceneId} "${title}": revise.`,
    `Requested change: ${notes}`,
    `Set its status to "revising" while you work and back to "built" when the change is playable, then run cut_project.py sync and check.`,
  ].join("\n");
}

export type CutSessions = ReturnType<typeof openCutSessions>;

const processState = globalThis as typeof globalThis & { __cutSessions?: CutSessions };

/** The process-wide store, driving the real Pi runtime. */
export function cutSessions(): CutSessions {
  return (processState.__cutSessions ??= openCutSessions({ runtime: defaultRuntime() }));
}

function defaultRuntime(): CutRuntime {
  return {
    async createConversation() {
      const [{ startup }, { loadProviders }] = await Promise.all([import("../startup"), import("../settings")]);
      const settings = loadProviders();
      const provider = settings.providers.find((p) => p.id === settings.defaultProviderId);
      if (!provider?.modelId)
        throw new ApiError(409, "CUT_NO_MODEL", "Choose a default provider and model in Settings → Providers");
      return (await startup()).createConversation({
        providerId: provider.id,
        modelId: provider.modelId,
        knowledgeBaseIds: [],
        mcpServerIds: [],
      });
    },
    async submit(conversationId, requestId, content) {
      const { startup } = await import("../startup");
      return (await (await startup()).getSession(conversationId)).submit(requestId, content);
    },
  };
}

async function writeJsonAtomic(path: string, value: unknown) {
  await writeFile(`${path}.tmp`, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

export function openCutSessions(options: { runtime: CutRuntime }) {
  const { runtime } = options;
  const directory = resolve(process.env.DATA_DIR || "data");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, "cut.sqlite");
  const db = new DatabaseSync(file);
  chmodSync(file, 0o600);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL");
  db.exec(`CREATE TABLE IF NOT EXISTS cut_sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS cut_sources (
    id TEXT NOT NULL,
    cut_session_id TEXT NOT NULL REFERENCES cut_sessions(id),
    position INTEGER NOT NULL,
    label TEXT NOT NULL,
    location TEXT NOT NULL,
    kind TEXT NOT NULL,
    PRIMARY KEY (cut_session_id, id)
  )`);
  // Every decision is kept; the latest per scene is the current one.
  db.exec(`CREATE TABLE IF NOT EXISTS cut_reviews (
    id TEXT PRIMARY KEY,
    cut_session_id TEXT NOT NULL REFERENCES cut_sessions(id),
    scene_id TEXT NOT NULL,
    decision TEXT NOT NULL,
    notes TEXT NOT NULL,
    scene_digest TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);

  type Row = { id: string; title: string; conversation_id: string; created_at: string };
  const summary = (row: Row): CutSessionSummary => ({
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    conversationId: row.conversation_id,
  });
  function row(id: string) {
    const found = db.prepare("SELECT * FROM cut_sessions WHERE id=?").get(id) as Row | undefined;
    if (!found) throw notFound();
    return found;
  }
  function sources(id: string): CutSource[] {
    return (
      db
        .prepare("SELECT id, label, location, kind FROM cut_sources WHERE cut_session_id=? ORDER BY position")
        .all(id) as CutSource[]
    ).map((source) => ({ ...source }));
  }

  async function classifySources(locations: string[]): Promise<CutSource[]> {
    const result: CutSource[] = [];
    for (const [index, raw] of locations.map((value) => value.trim()).filter(Boolean).entries()) {
      const sourceId = `src${index + 1}`;
      if (/^https?:\/\//i.test(raw)) {
        try {
          const url = new URL(raw);
          if (url.username || url.password) throw Error();
        } catch {
          throw invalid(`Not a usable link: ${raw}`);
        }
        result.push({ id: sourceId, label: raw, location: raw, kind: "url" });
        continue;
      }
      if (!isAbsolute(raw)) throw invalid(`Use an absolute file path or an http(s) link: ${raw}`);
      const info = await stat(raw).catch(() => undefined);
      if (!info?.isFile()) throw invalid(`Source file not found: ${raw}`);
      result.push({ id: sourceId, label: raw.split("/").pop() || raw, location: raw, kind: "file" });
    }
    if (result.length > 50) throw invalid("Add at most 50 sources");
    return result;
  }

  function latestReviews(id: string, digests: Record<string, string>): CutReview[] {
    const rows = db
      .prepare(
        `SELECT scene_id, decision, notes, scene_digest, created_at FROM cut_reviews
          WHERE rowid IN (SELECT MAX(rowid) FROM cut_reviews WHERE cut_session_id=? GROUP BY scene_id)
          ORDER BY scene_id`,
      )
      .all(id) as { scene_id: string; decision: "approve" | "revise"; notes: string; scene_digest: string; created_at: string }[];
    return rows.map((review) => ({
      sceneId: review.scene_id,
      decision: review.decision,
      notes: review.notes,
      createdAt: review.created_at,
      stale: digests[review.scene_id] !== review.scene_digest,
    }));
  }

  return {
    async create(input: CreateCutInput): Promise<CutSessionDetail> {
      const brief = typeof input.brief === "string" ? input.brief.trim() : "";
      if (!brief) throw invalid("Describe what the cut should explain");
      if (brief.length > 20000) throw invalid("Keep the brief under 20,000 characters");
      const aspectRatio = input.aspectRatio ?? "16:9";
      if (!(aspectRatio in ASPECT_RATIOS)) throw invalid("Unknown aspect ratio");
      const title = (input.title?.trim() || brief.split("\n")[0]).slice(0, 120);
      const sourceList = await classifySources(input.sources ?? []);
      const conversation = await runtime.createConversation();
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      const folder = projectFolder(conversation.id);
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const { width, height } = ASPECT_RATIOS[aspectRatio];
      const starter = initialProject({ title, summary: "", width, height });
      starter.sources = sourceList.map((source) => ({ id: source.id, label: source.label, location: source.location }));
      await writeJsonAtomic(join(folder, CUT_PROJECT_FILE), starter);
      db.exec("BEGIN");
      try {
        db.prepare("INSERT INTO cut_sessions(id, title, conversation_id, created_at) VALUES(?,?,?,?)").run(
          id,
          title,
          conversation.id,
          createdAt,
        );
        const insert = db.prepare(
          "INSERT INTO cut_sources(id, cut_session_id, position, label, location, kind) VALUES(?,?,?,?,?,?)",
        );
        sourceList.forEach((source, position) =>
          insert.run(source.id, id, position, source.label, source.location, source.kind),
        );
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      await runtime.submit(
        conversation.id,
        `cut-intake-${id}`,
        intakeMessage({ title, brief, aspectRatio, sources: sourceList, length: input.length }),
      );
      return this.detail(id);
    },

    list(): CutSessionSummary[] {
      return (db.prepare("SELECT * FROM cut_sessions ORDER BY created_at, id").all() as Row[]).map(summary);
    },

    get(id: string): CutSessionSummary {
      return summary(row(id));
    },

    async detail(id: string): Promise<CutSessionDetail> {
      const session = summary(row(id));
      const reading = await readProject(projectFolder(session.conversationId));
      return {
        ...session,
        sources: sources(id),
        project: reading.project,
        issues: reading.issues,
        reviews: latestReviews(id, reading.sceneDigests),
        previewRevision: reading.previewRevision,
      };
    },

    /** Apply a user action: record it and hand it to the agent as a message. */
    async act(id: string, action: CutAction): Promise<CutSessionDetail> {
      const session = summary(row(id));
      const requestId = `cut-${action.op}-${randomUUID()}`;
      if (action.op === "review") {
        const notes = (action.notes ?? "").trim().slice(0, 4000);
        if (action.decision !== "approve" && action.decision !== "revise") throw invalid("Choose approve or revise");
        if (action.decision === "revise" && !notes) throw invalid("Say what should change in this scene");
        const reading = await readProject(projectFolder(session.conversationId));
        const scene = reading.project?.scenes.find((s) => s.id === action.sceneId);
        if (!scene) throw new ApiError(409, "CUT_NOT_READY", "This scene is not in the current project record");
        db.prepare(
          "INSERT INTO cut_reviews(id, cut_session_id, scene_id, decision, notes, scene_digest, created_at) VALUES(?,?,?,?,?,?,?)",
        ).run(randomUUID(), id, scene.id, action.decision, notes, reading.sceneDigests[scene.id], new Date().toISOString());
        await runtime.submit(session.conversationId, requestId, reviewMessage(scene.id, scene.title, action.decision, notes));
      } else if (action.op === "export") {
        const kind = action.kind === "final" ? "final" : "review";
        await runtime.submit(
          session.conversationId,
          requestId,
          `[剪辑仔] Export a ${kind} cut of the current reviewed timeline into ./cut/renders/, verify it as the video-cut export stage requires, and add it to exports in ./cut/${CUT_PROJECT_FILE}.`,
        );
      } else if (action.op === "continue") {
        await runtime.submit(
          session.conversationId,
          requestId,
          `[剪辑仔] Continue with the next incomplete stage, keep ./cut/${CUT_PROJECT_FILE} current, and stop at the next review checkpoint.`,
        );
      } else throw invalid("Unknown action");
      return this.detail(id);
    },

    /** A file inside the project folder, for the preview and exports. */
    async projectFile(id: string, relative: string) {
      const { conversation_id } = row(id);
      return resolveInside(projectFolder(conversation_id), relative);
    },

    projectRoot(id: string) {
      return projectFolder(row(id).conversation_id);
    },

    /** A local source file the user added, for playback. */
    async sourceFile(id: string, sourceId: string) {
      row(id);
      const source = db
        .prepare("SELECT location, kind FROM cut_sources WHERE cut_session_id=? AND id=?")
        .get(id, sourceId) as { location: string; kind: string } | undefined;
      if (!source || source.kind !== "file" || !isMediaPath(source.location)) throw new ApiError(404, "CUT_NOT_FOUND", "Source not found");
      return source.location;
    },

    close() {
      if (db.isOpen) db.close();
    },
  };
}
