import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeAtomic } from "../src/lib/server/shared/atomic";
import { openDatabase } from "../src/lib/server/shared/sqlite";
import { processSingleton } from "../src/lib/server/shared/singleton";

// What every feature's server code shares: atomic writes, the app's SQLite
// files and process-wide singletons.

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
const temp = async () => {
  const dir = await mkdtemp(join(tmpdir(), "shared-"));
  dirs.push(dir);
  return dir;
};

test("concurrent atomic writes to one file all succeed and leave one complete value", async () => {
  const dir = await temp();
  const file = join(dir, "thread.md");
  const values = Array.from({ length: 50 }, (_, i) => `value ${i}\n`.repeat(2000));
  await Promise.all(values.map((value) => writeAtomic(file, value)));
  expect(values).toContain(await readFile(file, "utf8"));
  expect(await readdir(dir)).toEqual(["thread.md"]);
});

test("an atomic write can set the file's mode", async () => {
  const dir = await temp();
  const file = join(dir, "state.json");
  await writeAtomic(file, "{}\n", { mode: 0o600 });
  expect((await stat(file)).mode & 0o777).toBe(0o600);
});

test("app databases live in the data directory, private to the user", async () => {
  const dir = await temp();
  vi.stubEnv("DATA_DIR", join(dir, "data"));
  const db = openDatabase("example.sqlite");
  try {
    db.exec("CREATE TABLE t (x)");
    expect((db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode).toBe("wal");
  } finally {
    db.close();
  }
  expect((await stat(join(dir, "data"))).mode & 0o777).toBe(0o700);
  expect((await stat(join(dir, "data", "example.sqlite"))).mode & 0o777).toBe(0o600);
});

test("a process singleton is created once and shared by every caller", () => {
  const key = `__sharedTest${Math.random()}`;
  let created = 0;
  const make = () => ({ n: ++created });
  const first = processSingleton(key, make);
  expect(processSingleton(key, make)).toBe(first);
  expect(created).toBe(1);
  expect((globalThis as Record<string, unknown>)[key]).toBe(first);
});
