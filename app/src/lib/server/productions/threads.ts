import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TextAnchor, Thread, ThreadComment } from "$lib/productions";

// Thread files (ADR 0002): one Markdown file per Thread under review/threads/
// in the Production folder, readable by people and outside agents. The skill
// package's review helper (boring-video/scripts/review.mjs) reads and appends
// to the same format; keep the two in step.
//
//   ---
//   id: "t1a2b3c4d"
//   artifact: "topic"
//   path: "content/TOPIC.md"
//   status: "open"
//   version: "<sha-256 of the Artifact when commented>"
//   created: "2026-12-03T10:00:00.000Z"
//   quote: "the quoted words"        (quote, prefix, suffix only for anchored Comments)
//   prefix: "text before them"
//   suffix: "text after them"
//   ---
//
//   <!-- comment by=user at=2026-12-03T10:00:00.000Z -->
//   The Comment.
//
//   <!-- comment by=agent at=2026-12-03T10:05:00.000Z -->
//   A reply.
//
// Every front-matter value is JSON. A body line that would read as a comment
// marker is written with one extra leading backslash.

export const THREADS_FOLDER = "review/threads";
const MARKER = /^<!-- comment by=(user|agent) at=(\S+) -->$/;
const ESCAPABLE = /^\\*<!-- comment /;

export const newThreadId = () => `t${randomBytes(4).toString("hex")}`;
export const threadPath = (id: string) => `${THREADS_FOLDER}/${id}.md`;

function escapeBody(body: string) {
  return body
    .split("\n")
    .map((line) => (ESCAPABLE.test(line) ? `\\${line}` : line))
    .join("\n");
}

function unescapeBody(body: string) {
  return body
    .split("\n")
    .map((line) => (/^\\+<!-- comment /.test(line) ? line.slice(1) : line))
    .join("\n");
}

export function formatThread(thread: Thread): string {
  const front: [string, unknown][] = [
    ["id", thread.id],
    ["artifact", thread.artifactId],
    ["path", thread.path],
    ["status", thread.status],
    ["version", thread.version],
    ["created", thread.createdAt],
    ...(thread.anchor
      ? ([
          ["quote", thread.anchor.quote],
          ["prefix", thread.anchor.prefix],
          ["suffix", thread.anchor.suffix],
        ] as [string, unknown][])
      : []),
  ];
  const comments = thread.comments.map(
    (comment) => `<!-- comment by=${comment.author} at=${comment.at} -->\n${escapeBody(comment.body.trim())}\n`,
  );
  return `---\n${front.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n\n${comments.join("\n")}`;
}

/** Parse a Thread file; undefined when it is not one. */
export function parseThread(text: string): Thread | undefined {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") return;
  const end = lines.indexOf("---", 1);
  if (end < 0) return;
  const front: Record<string, unknown> = {};
  for (const line of lines.slice(1, end)) {
    const split = line.indexOf(": ");
    if (split < 0) continue;
    try {
      front[line.slice(0, split)] = JSON.parse(line.slice(split + 2));
    } catch {
      return;
    }
  }
  const strings = ["id", "artifact", "path", "status", "version", "created"];
  if (strings.some((key) => typeof front[key] !== "string")) return;
  if (front.status !== "open" && front.status !== "resolved") return;
  const comments: ThreadComment[] = [];
  let current: { author: "user" | "agent"; at: string; lines: string[] } | undefined;
  const flush = () => {
    if (current) comments.push({ author: current.author, at: current.at, body: unescapeBody(current.lines.join("\n").trim()) });
  };
  for (const line of lines.slice(end + 1)) {
    const marker = MARKER.exec(line);
    if (marker) {
      flush();
      current = { author: marker[1] as "user" | "agent", at: marker[2], lines: [] };
    } else current?.lines.push(line);
  }
  flush();
  const anchor: TextAnchor | undefined =
    typeof front.quote === "string"
      ? {
          quote: front.quote,
          prefix: typeof front.prefix === "string" ? front.prefix : "",
          suffix: typeof front.suffix === "string" ? front.suffix : "",
        }
      : undefined;
  return {
    id: front.id as string,
    artifactId: front.artifact as string,
    path: front.path as string,
    status: front.status,
    ...(anchor ? { anchor } : {}),
    version: front.version as string,
    createdAt: front.created as string,
    comments,
  };
}

/** Every Thread in a Production folder, oldest first. Unreadable files are skipped. */
export async function readThreads(folder: string): Promise<Thread[]> {
  const directory = join(folder, THREADS_FOLDER);
  const names = await readdir(directory).catch(() => [] as string[]);
  const threads: Thread[] = [];
  for (const name of names.filter((n) => /^t[0-9a-f]{8}\.md$/.test(n))) {
    const thread = parseThread(await readFile(join(directory, name), "utf8").catch(() => ""));
    if (thread && `${thread.id}.md` === name) threads.push(thread);
  }
  return threads.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export async function writeThread(folder: string, thread: Thread) {
  const file = join(folder, threadPath(thread.id));
  await mkdir(join(folder, THREADS_FOLDER), { recursive: true });
  await writeFile(`${file}.tmp`, formatThread(thread));
  await rename(`${file}.tmp`, file);
}
