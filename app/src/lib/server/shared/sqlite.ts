import { DatabaseSync } from "node:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

/** The app's data directory (`DATA_DIR`, default `data`), created private to the user. */
export function dataDirectory() {
  const directory = resolve(process.env.DATA_DIR || "data");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  return directory;
}

/**
 * Open one of the app's SQLite files: private to the user, write-ahead logged
 * and fully synchronous. A relative name is placed in the data directory.
 */
export function openDatabase(file: string, pragmas = "") {
  const path = isAbsolute(file) ? file : join(dataDirectory(), file);
  const db = new DatabaseSync(path);
  chmodSync(path, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; ${pragmas}`);
  return db;
}
