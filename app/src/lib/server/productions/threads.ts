import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import * as core from "$review";
import { writeAtomic } from "$lib/server/shared/atomic";
import type { Thread } from "$lib/productions";

// Thread files (ADR 0002): one Markdown file per Thread under review/threads/
// in the Production folder, readable by people and outside agents. The format
// lives in the skill package's review-core.mjs, which its review helper uses
// too; see references/review-files.md.

export const { THREADS_FOLDER, threadPath } = core;
export const formatThread: (thread: Thread) => string = core.formatThread;
/** Parse a Thread file; undefined when it is not one. */
export const parseThread: (text: string) => Thread | undefined = core.parseThread;
/** Every Thread in a Production folder, oldest first. Unreadable files are skipped. */
export const readThreads: (folder: string) => Promise<Thread[]> = core.readThreads;

export const newThreadId = () => `t${randomBytes(4).toString("hex")}`;

export async function writeThread(folder: string, thread: Thread) {
  const file = join(folder, threadPath(thread.id));
  await mkdir(join(folder, THREADS_FOLDER), { recursive: true });
  await writeAtomic(file, formatThread(thread));
}
