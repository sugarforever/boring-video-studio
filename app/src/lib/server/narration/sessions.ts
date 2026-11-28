import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, chmodSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve, join, extname, basename } from "node:path";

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

// A domain error whose `code` tells the HTTP layer apart a missing entity
// (404) from a refused-but-well-formed edit (400), without the domain layer
// depending on the HTTP error type.
export class NarrationError extends Error {
  constructor(
    public code: "NOT_FOUND" | "INVALID",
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
  return (processState.__narrationSessions ??= openRecordingSessions());
}

export function openRecordingSessions() {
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
    close() {
      if (!open) return;
      open = false;
      db.close();
    },
  };
}
