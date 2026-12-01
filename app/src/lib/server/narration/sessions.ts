import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, chmodSync, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve, join, extname, basename } from "node:path";
import {
  CaptureError,
  NARRATION_AUDIO_FORMAT,
  type AudioFormat,
  type AssembledArtifact,
  type Capabilities,
  type CaptureTransport,
} from "./capture";
import { swiftCaptureTransport } from "./swift-capture";
import { fakeCaptureTransport } from "./fake-capture";

// Re-exported so callers and tests resolve the capture contract through the
// RecordingSession module they already use.
export {
  CaptureError,
  NARRATION_AUDIO_FORMAT,
  type AudioFormat,
  type AssembledArtifact,
  type Capabilities,
  type CaptureTransport,
};

export interface Card {
  id: string;
  text: string;
}

export interface RecordingSessionSnapshot {
  id: string;
  title: string;
  createdAt: string;
  cards: Card[];
}

export interface RecordingSessionSummary {
  id: string;
  title: string;
  createdAt: string;
  cardCount: number;
}

// One recorded attempt at a Card, saved to disk and bound to the Card recording
// started on. A Card may accumulate many Takes; source audio is never
// overwritten.
export interface Take {
  id: string;
  cardId: string;
  path: string;
  scriptSnapshot: string;
  durationMs?: number;
  createdAt: string;
}

// The reading view's per-Card Selection state: the chosen Take, if any, and
// whether the Card's current text has drifted from that Take's script snapshot.
export interface CardState {
  cardId: string;
  selectedTakeId?: string;
  snapshotDiffers: boolean;
}

export interface RecordingStatus {
  state: "idle" | "recording";
  recordingSessionId?: string;
  cardId?: string;
  takeId?: string;
}

// A domain error whose `code` tells the HTTP layer apart a missing entity
// (404) from a refused-but-well-formed edit (400), a blocked capture, and a
// conflicting recording state, without the domain layer depending on HTTP.
export class NarrationError extends Error {
  constructor(
    public code: "NOT_FOUND" | "INVALID" | "BLOCKED" | "CONFLICT" | "HAS_TAKES",
    message: string,
  ) {
    super(message);
    this.name = "NarrationError";
  }
}

/**
 * Split a Script into Cards by blank-line paragraphs. A blank line is one that
 * holds only whitespace. Each paragraph's text is kept verbatim — internal
 * newlines, leading indentation and spacing are preserved; the Script is never
 * rewritten. Only the blank-line delimiters and whitespace-only paragraphs are
 * dropped.
 */
// Reported when no transport is wired or the helper cannot be reached, so the
// UI shows a blocked state while reading and flipping keep working.
const UNAVAILABLE_CAPABILITIES: Capabilities = {
  available: false,
  microphone: "unknown",
  canCapture: false,
  format: NARRATION_AUDIO_FORMAT,
};

// One stored Take row as the Takes table holds it.
interface TakeRow {
  id: string;
  card_id: string;
  path: string;
  script_snapshot: string;
  duration_ms: number | null;
  created_at: string;
}

// Translate a capture-side failure into the matching domain error so the HTTP
// layer renders a clear blocked/invalid state instead of a 500. A helper that is
// unavailable or whose microphone is blocked maps to BLOCKED; a capture that
// started but could not be finalized maps to INVALID.
function captureFailure(cause: unknown): NarrationError | undefined {
  if (cause instanceof CaptureError)
    return new NarrationError(
      cause.code === "failed" ? "INVALID" : "BLOCKED",
      cause.message,
    );
  return undefined;
}

export function splitScript(script: string): string[] {
  return script
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n+/)
    .filter((paragraph) => paragraph.trim().length > 0);
}

export type RecordingSessions = ReturnType<typeof openRecordingSessions>;

// SvelteKit routes and the custom Node entrypoint are separate bundles; keep a
// single long-lived narration store on the process global so both resolve it.
const processState = globalThis as typeof globalThis & {
  __narrationSessions?: RecordingSessions;
};

export function recordingSessions(): RecordingSessions {
  return (processState.__narrationSessions ??= openRecordingSessions({
    transport: defaultTransport(),
  }));
}

// The default capture transport for a running backend. Selected lazily so that
// opening the narration store never spawns the helper on its own; the helper
// starts on the first capability probe or record. `NARRATION_CAPTURE_FAKE=1`
// swaps in an in-process fake that writes a silent WAV — for the UI smoke only,
// never a substitute for on-device real-microphone acceptance.
function defaultTransport(): CaptureTransport {
  return process.env.NARRATION_CAPTURE_FAKE === "1"
    ? fakeCaptureTransport()
    : swiftCaptureTransport();
}

export function openRecordingSessions(
  options: { transport?: CaptureTransport } = {},
) {
  const transport = options.transport;
  const directory = resolve(process.env.DATA_DIR || "data");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  // A RecordingSession's data lives in its own database file, separate from the
  // Pi conversation history kept in app.sqlite.
  const file = join(directory, "narration.sqlite");
  const db = new DatabaseSync(file);
  chmodSync(file, 0o600);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL");
  db.exec(`CREATE TABLE IF NOT EXISTS recording_sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    recording_session_id TEXT NOT NULL REFERENCES recording_sessions(id),
    position INTEGER NOT NULL,
    text TEXT NOT NULL
  )`);
  // Incremental, non-destructive migration: adding the Takes table leaves every
  // ticket-01 RecordingSession and Card untouched.
  db.exec(`CREATE TABLE IF NOT EXISTS takes (
    id TEXT PRIMARY KEY,
    recording_session_id TEXT NOT NULL REFERENCES recording_sessions(id),
    card_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    path TEXT NOT NULL,
    script_snapshot TEXT NOT NULL,
    duration_ms INTEGER,
    created_at TEXT NOT NULL
  )`);
  // The single Take chosen as a Card's final audio — exactly one per Card once
  // chosen. Adding this table leaves every earlier RecordingSession, Card and
  // Take untouched (non-destructive migration).
  db.exec(`CREATE TABLE IF NOT EXISTS selections (
    recording_session_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    take_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (recording_session_id, card_id)
  )`);
  // The Assembled Audio registered for a RecordingSession, keyed by the content
  // of its Selection set (`job_id`): the same Selections always resolve to the
  // same registered file, so a preview and a later export return identical
  // audio, and re-assembling is idempotent.
  db.exec(`CREATE TABLE IF NOT EXISTS assembled (
    recording_session_id TEXT NOT NULL,
    job_id TEXT NOT NULL,
    path TEXT NOT NULL,
    duration_ms INTEGER,
    created_at TEXT NOT NULL,
    PRIMARY KEY (recording_session_id, job_id)
  )`);

  // Where the helper writes raw Take audio, under the backend data directory and
  // never overwritten by a later Take.
  const takesDirectory = join(directory, "narration-takes");
  // Where assembled output lives — a separate tree from the source Takes, so
  // assembly never writes over a Selection's source audio.
  const assembledDirectory = join(directory, "narration-assembled");

  // The sole in-progress recording for this store instance — one capture owner.
  let active:
    | {
        recordingSessionId: string;
        cardId: string;
        takeId: string;
        path: string;
        scriptSnapshot: string;
        startedAt: string;
      }
    | undefined;

  function snapshot(id: string): RecordingSessionSnapshot | undefined {
    const row = db
      .prepare("SELECT id, title, created_at FROM recording_sessions WHERE id=?")
      .get(id) as { id: string; title: string; created_at: string } | undefined;
    if (!row) return undefined;
    const cards = db
      .prepare(
        "SELECT id, text FROM cards WHERE recording_session_id=? ORDER BY position, id",
      )
      .all(id) as { id: string; text: string }[];
    return {
      id: row.id,
      title: row.title,
      createdAt: row.created_at,
      cards: cards.map((card) => ({ id: card.id, text: card.text })),
    };
  }

  function requireCard(
    recordingSessionId: string,
    cardId: string,
  ): { position: number; text: string } {
    const card = db
      .prepare(
        "SELECT position, text FROM cards WHERE id=? AND recording_session_id=?",
      )
      .get(cardId, recordingSessionId) as
      | { position: number; text: string }
      | undefined;
    if (!card) throw new NarrationError("NOT_FOUND", "Card not found");
    return card;
  }

  // A structural edit must never change a recording's ownership underneath it;
  // manual Card-flip (a reading-position change) is a UI action and stays
  // available because it never calls the service (spec User Story 42).
  function refuseWhileRecording(recordingSessionId: string) {
    if (active && active.recordingSessionId === recordingSessionId)
      throw new NarrationError(
        "CONFLICT",
        "Stop recording before restructuring Cards",
      );
  }

  function cardTakeCount(recordingSessionId: string, cardId: string): number {
    return (
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM takes WHERE recording_session_id=? AND card_id=?",
        )
        .get(recordingSessionId, cardId) as { n: number }
    ).n;
  }

  // Splitting or merging a Card that already has Takes would leave those Takes
  // with unclear ownership, so this iteration refuses the structural edit and
  // tells the narrator to preserve (duplicate) the original Card first (spec
  // User Story 41).
  function refuseIfCardHasTakes(recordingSessionId: string, cardId: string) {
    if (cardTakeCount(recordingSessionId, cardId) > 0)
      throw new NarrationError(
        "HAS_TAKES",
        "This Card already has Takes — preserve (duplicate) the original Card before splitting or merging it",
      );
  }

  function requireTransport(): CaptureTransport {
    if (!transport)
      throw new NarrationError("BLOCKED", "Audio capture helper is unavailable");
    return transport;
  }

  function requireAssembly(): NonNullable<CaptureTransport["assemble"]> {
    const capture = transport;
    if (!capture?.assemble)
      throw new NarrationError("BLOCKED", "Audio assembly helper is unavailable");
    return capture.assemble.bind(capture);
  }

  function takeRow(row: TakeRow): Take {
    return {
      id: row.id,
      cardId: row.card_id,
      path: row.path,
      scriptSnapshot: row.script_snapshot,
      durationMs: row.duration_ms ?? undefined,
      createdAt: row.created_at,
    };
  }

  let open = true;
  return {
    create(input: { title?: string; script: string }): RecordingSessionSnapshot {
      const id = randomUUID();
      const title = input.title?.trim() || "Untitled";
      const createdAt = new Date().toISOString();
      db.prepare(
        "INSERT INTO recording_sessions(id, title, created_at) VALUES(?,?,?)",
      ).run(id, title, createdAt);
      const insert = db.prepare(
        "INSERT INTO cards(id, recording_session_id, position, text) VALUES(?,?,?,?)",
      );
      splitScript(input.script).forEach((text, position) => {
        insert.run(randomUUID(), id, position, text);
      });
      return snapshot(id)!;
    },
    async createFromFile(path: string): Promise<RecordingSessionSnapshot> {
      const extension = extname(path).toLowerCase();
      if (extension !== ".txt" && extension !== ".md") {
        throw new NarrationError("INVALID", "Import a .txt or .md file");
      }
      const script = await readFile(path, "utf8");
      const title = basename(path, extname(path));
      return this.create({ title, script });
    },
    editCardText(
      recordingSessionId: string,
      cardId: string,
      text: string,
    ): RecordingSessionSnapshot {
      const result = db
        .prepare(
          "UPDATE cards SET text=? WHERE id=? AND recording_session_id=?",
        )
        .run(text, cardId, recordingSessionId);
      if (result.changes === 0)
        throw new NarrationError("NOT_FOUND", "Card not found");
      return snapshot(recordingSessionId)!;
    },
    reorderCards(
      recordingSessionId: string,
      orderedCardIds: string[],
    ): RecordingSessionSnapshot {
      refuseWhileRecording(recordingSessionId);
      const current = db
        .prepare("SELECT id FROM cards WHERE recording_session_id=?")
        .all(recordingSessionId) as { id: string }[];
      const have = new Set(current.map((card) => card.id));
      const want = new Set(orderedCardIds);
      if (
        orderedCardIds.length !== current.length ||
        want.size !== orderedCardIds.length ||
        orderedCardIds.some((id) => !have.has(id))
      ) {
        throw new NarrationError(
          "INVALID",
          "Order must be a permutation of this RecordingSession's Cards",
        );
      }
      const update = db.prepare(
        "UPDATE cards SET position=? WHERE id=? AND recording_session_id=?",
      );
      orderedCardIds.forEach((id, position) =>
        update.run(position, id, recordingSessionId),
      );
      return snapshot(recordingSessionId)!;
    },
    splitCard(
      recordingSessionId: string,
      cardId: string,
      offset: number,
    ): RecordingSessionSnapshot {
      refuseWhileRecording(recordingSessionId);
      refuseIfCardHasTakes(recordingSessionId, cardId);
      const card = requireCard(recordingSessionId, cardId);
      // Split is a user-chosen cut; trim the whitespace that sits at the cut so
      // neither new Card begins or ends on the boundary gap.
      const head = card.text.slice(0, offset).trim();
      const rest = card.text.slice(offset).trim();
      if (!head || !rest)
        throw new NarrationError("INVALID", "Split offset would leave an empty Card");
      db.prepare(
        "UPDATE cards SET position=position+1 WHERE recording_session_id=? AND position>?",
      ).run(recordingSessionId, card.position);
      db.prepare("UPDATE cards SET text=? WHERE id=?").run(head, cardId);
      db.prepare(
        "INSERT INTO cards(id, recording_session_id, position, text) VALUES(?,?,?,?)",
      ).run(randomUUID(), recordingSessionId, card.position + 1, rest);
      return snapshot(recordingSessionId)!;
    },
    mergeCards(recordingSessionId: string, cardId: string): RecordingSessionSnapshot {
      refuseWhileRecording(recordingSessionId);
      const card = requireCard(recordingSessionId, cardId);
      const next = db
        .prepare(
          "SELECT id, text FROM cards WHERE recording_session_id=? AND position>? ORDER BY position, id LIMIT 1",
        )
        .get(recordingSessionId, card.position) as
        | { id: string; text: string }
        | undefined;
      if (!next)
        throw new NarrationError("INVALID", "No Card after this one to merge");
      // Either Card's Takes would be orphaned by the merge, so refuse if the
      // target or the Card being folded into it has any.
      refuseIfCardHasTakes(recordingSessionId, cardId);
      refuseIfCardHasTakes(recordingSessionId, next.id);
      // Join with a single space so the two Cards read as one breath.
      db.prepare("UPDATE cards SET text=? WHERE id=?").run(
        `${card.text} ${next.text}`,
        cardId,
      );
      db.prepare("DELETE FROM cards WHERE id=?").run(next.id);
      return snapshot(recordingSessionId)!;
    },
    list(): RecordingSessionSummary[] {
      const rows = db
        .prepare(
          `SELECT s.id AS id, s.title AS title, s.created_at AS created_at,
                  COUNT(c.id) AS card_count
             FROM recording_sessions s
             LEFT JOIN cards c ON c.recording_session_id = s.id
            GROUP BY s.id
            ORDER BY s.created_at, s.id`,
        )
        .all() as {
        id: string;
        title: string;
        created_at: string;
        card_count: number;
      }[];
      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        cardCount: Number(row.card_count),
      }));
    },
    get(id: string): RecordingSessionSnapshot | undefined {
      return snapshot(id);
    },

    // Probe the Swift helper for whether capture can start right now. Never
    // throws for an unavailable helper — it reports it, so the UI can show a
    // blocked state while reading and flipping keep working.
    async capabilities(): Promise<Capabilities> {
      if (!transport) return UNAVAILABLE_CAPABILITIES;
      try {
        return await transport.capabilities();
      } catch {
        return UNAVAILABLE_CAPABILITIES;
      }
    },

    // Ask the OS for microphone access on an explicit user action and report
    // the refreshed capabilities. Never called by a capability probe. Requesting
    // access never starts a recording — the narrator still presses record.
    async requestMicrophoneAccess(): Promise<Capabilities> {
      const capture = requireTransport();
      return capture.requestPermission();
    },

    // Start a recording bound to `cardId`. Start, stop and Card-flip are
    // independent: this binds the Take to the Card it started on and nothing
    // moves it afterwards. Refused when a recording is already in progress or
    // when the microphone is blocked/unavailable.
    async startRecording(
      recordingSessionId: string,
      cardId: string,
    ): Promise<RecordingStatus> {
      const capture = requireTransport();
      if (active)
        throw new NarrationError(
          "CONFLICT",
          "A recording is already in progress",
        );
      const card = requireCard(recordingSessionId, cardId);
      let caps: Capabilities;
      try {
        caps = await capture.capabilities();
      } catch (cause) {
        // A helper that cannot even answer the probe is a blocked state, not a
        // crash: surface it so reading and flipping keep working.
        throw captureFailure(cause) ?? cause;
      }
      if (!caps.canCapture)
        throw new NarrationError(
          "BLOCKED",
          caps.available
            ? "Microphone access is blocked; allow it in System Settings to record"
            : "Audio capture helper is unavailable",
        );
      const takeId = randomUUID();
      const directoryForSession = join(takesDirectory, recordingSessionId);
      mkdirSync(directoryForSession, { recursive: true, mode: 0o700 });
      const path = join(directoryForSession, `${takeId}.wav`);
      try {
        await capture.start({
          takeId,
          cardId,
          path,
          format: NARRATION_AUDIO_FORMAT,
        });
      } catch (cause) {
        throw captureFailure(cause) ?? cause;
      }
      active = {
        recordingSessionId,
        cardId,
        takeId,
        path,
        scriptSnapshot: card.text,
        startedAt: new Date().toISOString(),
      };
      return {
        state: "recording",
        recordingSessionId,
        cardId,
        takeId,
      };
    },

    // Stop the in-progress recording and register the finalized Take. Returns
    // the saved Take; its audio stays on disk for playback.
    async stopRecording(recordingSessionId: string): Promise<Take> {
      const capture = requireTransport();
      if (!active || active.recordingSessionId !== recordingSessionId)
        throw new NarrationError("CONFLICT", "No recording is in progress");
      const pending = active;
      let artifact: { path: string; durationMs?: number };
      try {
        artifact = await capture.stop({ takeId: pending.takeId });
      } catch (cause) {
        // A failed stop leaves no registered Take; clear the in-progress state
        // so the narrator can try again.
        active = undefined;
        if (cause instanceof CaptureError)
          throw new NarrationError("INVALID", cause.message);
        throw cause;
      }
      const createdAt = new Date().toISOString();
      const position =
        (
          db
            .prepare(
              "SELECT COUNT(*) AS n FROM takes WHERE recording_session_id=? AND card_id=?",
            )
            .get(recordingSessionId, pending.cardId) as { n: number }
        ).n;
      db.prepare(
        `INSERT INTO takes(id, recording_session_id, card_id, position, path, script_snapshot, duration_ms, created_at)
         VALUES(?,?,?,?,?,?,?,?)`,
      ).run(
        pending.takeId,
        recordingSessionId,
        pending.cardId,
        position,
        artifact.path,
        pending.scriptSnapshot,
        artifact.durationMs ?? null,
        createdAt,
      );
      // The first successful Take of a Card becomes its Selection by default, so
      // a Card with one good Take needs no extra step. A later Take never
      // auto-replaces an existing Selection — this only fills an empty one.
      db.prepare(
        `INSERT OR IGNORE INTO selections(recording_session_id, card_id, take_id, created_at)
         VALUES(?,?,?,?)`,
      ).run(recordingSessionId, pending.cardId, pending.takeId, createdAt);
      active = undefined;
      return {
        id: pending.takeId,
        cardId: pending.cardId,
        path: artifact.path,
        scriptSnapshot: pending.scriptSnapshot,
        durationMs: artifact.durationMs,
        createdAt,
      };
    },

    // Assemble the Selections in Card order into one Assembled Audio and
    // register it. Gated: every Card must have a Selection, else the export is
    // refused and the missing Cards are named. Preview and export both call this,
    // so they return the identical registered file: the job is keyed by the
    // Selection set (idempotent), the output is written to a temp path and
    // atomically renamed, and the source Takes are only ever read.
    async assembleAudio(recordingSessionId: string): Promise<AssembledArtifact> {
      const snap = snapshot(recordingSessionId);
      if (!snap) throw new NarrationError("NOT_FOUND", "RecordingSession not found");
      const missing: string[] = [];
      const selected: Take[] = [];
      snap.cards.forEach((card, index) => {
        const take = this.selectedTake(recordingSessionId, card.id);
        if (!take) missing.push(`Card ${index + 1}`);
        else selected.push(take);
      });
      if (missing.length)
        throw new NarrationError(
          "INVALID",
          `Choose a Selection for ${missing.join(", ")} before exporting`,
        );
      const assemble = requireAssembly();
      // The job is keyed by the exact ordered Selection set, so the same
      // Selections always resolve to the same output: a preview and a later
      // export return the identical file, and re-assembling is idempotent.
      const jobId = createHash("sha256")
        .update(selected.map((take) => take.id).join("\n"))
        .digest("hex")
        .slice(0, 32);
      const output = join(assembledDirectory, recordingSessionId, `${jobId}.wav`);
      // A registered artifact for this exact job can be reused as-is — no rework,
      // no overwrite — as long as its file is still on disk. If the output was
      // removed, re-assemble from the retained source Takes rather than hand back
      // a path that no longer resolves.
      const existing = db
        .prepare(
          "SELECT path, duration_ms FROM assembled WHERE recording_session_id=? AND job_id=?",
        )
        .get(recordingSessionId, jobId) as
        | { path: string; duration_ms: number | null }
        | undefined;
      if (existing && existsSync(existing.path))
        return {
          jobId,
          path: existing.path,
          durationMs: existing.duration_ms ?? undefined,
        };
      mkdirSync(join(assembledDirectory, recordingSessionId), {
        recursive: true,
        mode: 0o700,
      });
      const artifact = await assemble({
        jobId,
        inputs: selected.map((take) => take.path),
        output,
        format: NARRATION_AUDIO_FORMAT,
      });
      // Register the output atomically: a single row names the file the helper
      // wrote and renamed into place.
      db.prepare(
        `INSERT OR REPLACE INTO assembled(recording_session_id, job_id, path, duration_ms, created_at)
         VALUES(?,?,?,?,?)`,
      ).run(
        recordingSessionId,
        jobId,
        artifact.path,
        artifact.durationMs ?? null,
        new Date().toISOString(),
      );
      return {
        jobId,
        path: artifact.path,
        durationMs: artifact.durationMs,
      };
    },

    recordingStatus(): RecordingStatus {
      if (!active) return { state: "idle" };
      return {
        state: "recording",
        recordingSessionId: active.recordingSessionId,
        cardId: active.cardId,
        takeId: active.takeId,
      };
    },

    listTakes(recordingSessionId: string, cardId: string): Take[] {
      const rows = db
        .prepare(
          `SELECT id, card_id, path, script_snapshot, duration_ms, created_at
             FROM takes WHERE recording_session_id=? AND card_id=?
            ORDER BY position, created_at`,
        )
        .all(recordingSessionId, cardId) as unknown as TakeRow[];
      return rows.map(takeRow);
    },

    // Per-Card Selection state for the reading view: which Take is selected (if
    // any) and whether the Card's current text has drifted from that Take's
    // script snapshot. Cards are returned in reading order.
    cardStates(recordingSessionId: string): CardState[] {
      const cards = db
        .prepare(
          "SELECT id, text FROM cards WHERE recording_session_id=? ORDER BY position, id",
        )
        .all(recordingSessionId) as { id: string; text: string }[];
      return cards.map((card) => {
        const selected = this.selectedTake(recordingSessionId, card.id);
        return {
          cardId: card.id,
          selectedTakeId: selected?.id,
          // A difference is only meaningful once a Selection exists; an empty
          // Card never "differs".
          snapshotDiffers: selected
            ? selected.scriptSnapshot !== card.text
            : false,
        };
      });
    },

    // Explicitly choose which Take is this Card's Selection. The Take must be
    // one recorded on this Card in this RecordingSession; selection stays under
    // the narrator's control and is never changed implicitly by a new Take.
    selectTake(
      recordingSessionId: string,
      cardId: string,
      takeId: string,
    ): Take {
      const row = db
        .prepare(
          `SELECT id, card_id, path, script_snapshot, duration_ms, created_at
             FROM takes WHERE id=? AND recording_session_id=? AND card_id=?`,
        )
        .get(takeId, recordingSessionId, cardId) as TakeRow | undefined;
      if (!row)
        throw new NarrationError("NOT_FOUND", "Take not found on this Card");
      db.prepare(
        `INSERT INTO selections(recording_session_id, card_id, take_id, created_at)
         VALUES(?,?,?,?)
         ON CONFLICT(recording_session_id, card_id)
         DO UPDATE SET take_id=excluded.take_id, created_at=excluded.created_at`,
      ).run(recordingSessionId, cardId, takeId, new Date().toISOString());
      return takeRow(row);
    },

    // The Take currently chosen as this Card's Selection, or undefined when the
    // Card has none yet. Scoped to the RecordingSession.
    selectedTake(recordingSessionId: string, cardId: string): Take | undefined {
      const row = db
        .prepare(
          `SELECT t.id, t.card_id, t.path, t.script_snapshot, t.duration_ms, t.created_at
             FROM selections s JOIN takes t ON t.id = s.take_id
            WHERE s.recording_session_id=? AND s.card_id=?`,
        )
        .get(recordingSessionId, cardId) as TakeRow | undefined;
      return row ? takeRow(row) : undefined;
    },

    // The on-disk audio for a single Take, for playback. Scoped to the
    // RecordingSession so one session can never read another's audio.
    takeFile(recordingSessionId: string, takeId: string): { path: string } {
      const row = db
        .prepare(
          "SELECT path FROM takes WHERE id=? AND recording_session_id=?",
        )
        .get(takeId, recordingSessionId) as { path: string } | undefined;
      if (!row) throw new NarrationError("NOT_FOUND", "Take not found");
      return { path: row.path };
    },

    async close() {
      if (!open) return;
      open = false;
      // Close the database synchronously (before the first await) so a caller
      // that does not await close() — as the reopen-after-close path does — never
      // races a later db.close() against a fresh connection on the same file.
      db.close();
      await transport?.close();
    },
  };
}
