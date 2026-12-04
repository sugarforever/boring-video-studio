#!/usr/bin/env node
// Review helper for a Boring Video Production folder. Agents use it to read the
// user's Threads and to reply in them; Boring Video Studio writes the same files.
// Run it from the Production folder (or pass --folder). No dependencies.
//
//   node review.mjs threads [--json] [--artifact <id or path>] [--status open|resolved]
//   node review.mjs reply <thread-id> <reply text>        (use "-" to read the reply from stdin)
//
// Only the user resolves Threads, so there is no resolve command.
// File format: references/review-files.md. Exit codes: 0 done, 1 failed, 2 usage.

import { randomBytes } from "node:crypto";
import { readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const THREADS_FOLDER = "review/threads";
const MARKER = /^<!-- comment by=(user|agent) at=(\S+) -->$/;

const usage = `Usage:
  review.mjs threads [--json] [--artifact <id or path>] [--status open|resolved] [--folder <dir>]
  review.mjs reply <thread-id> <reply text | -> [--folder <dir>]`;

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const escapeBody = (body) =>
  body
    .split("\n")
    .map((line) => (/^\\*<!-- comment /.test(line) ? `\\${line}` : line))
    .join("\n");
const unescapeBody = (body) =>
  body
    .split("\n")
    .map((line) => (/^\\+<!-- comment /.test(line) ? line.slice(1) : line))
    .join("\n");

/** Split a Thread file into its front matter (raw lines kept) and parsed Thread. */
function parse(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") return;
  const end = lines.indexOf("---", 1);
  if (end < 0) return;
  const front = {};
  for (const line of lines.slice(1, end)) {
    const split = line.indexOf(": ");
    if (split < 0) continue;
    try {
      front[line.slice(0, split)] = JSON.parse(line.slice(split + 2));
    } catch {
      return;
    }
  }
  if (!["id", "artifact", "path", "status", "version", "created"].every((key) => typeof front[key] === "string")) return;
  const comments = [];
  let current;
  const flush = () => current && comments.push({ author: current.author, at: current.at, body: unescapeBody(current.lines.join("\n").trim()) });
  for (const line of lines.slice(end + 1)) {
    const marker = MARKER.exec(line);
    if (marker) {
      flush();
      current = { author: marker[1], at: marker[2], lines: [] };
    } else current?.lines.push(line);
  }
  flush();
  return {
    id: front.id,
    artifactId: front.artifact,
    path: front.path,
    status: front.status,
    ...(typeof front.quote === "string"
      ? { anchor: { quote: front.quote, prefix: front.prefix ?? "", suffix: front.suffix ?? "" } }
      : {}),
    version: front.version,
    createdAt: front.created,
    comments,
  };
}

async function threads(folder) {
  const directory = join(folder, THREADS_FOLDER);
  const names = await readdir(directory).catch(() => []);
  const result = [];
  for (const name of names.filter((n) => /^t[0-9a-f]{8}\.md$/.test(n))) {
    const thread = parse(await readFile(join(directory, name), "utf8").catch(() => ""));
    if (thread && `${thread.id}.md` === name) result.push(thread);
  }
  return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

function show(thread) {
  const lines = [`${thread.id}  [${thread.status}]  ${thread.path}`];
  lines.push(thread.anchor ? thread.anchor.quote.split("\n").map((l) => `  > ${l}`).join("\n") : "  (the whole Artifact)");
  for (const comment of thread.comments) {
    lines.push(`  ${comment.author} · ${comment.at}`);
    lines.push(comment.body.split("\n").map((l) => `    ${l}`).join("\n"));
  }
  return lines.join("\n");
}

async function readStdin() {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (value === undefined) fail(usage, 2);
  args.splice(index, 2);
  return value;
};
const flag = (name) => {
  const index = args.indexOf(name);
  if (index >= 0) args.splice(index, 1);
  return index >= 0;
};

const folder = resolve(option("--folder") ?? process.cwd());
const [command, ...rest] = args;

if (command === "threads") {
  const json = flag("--json");
  const artifact = option("--artifact");
  const status = option("--status");
  if (args.length !== 1) fail(usage, 2);
  if (status && status !== "open" && status !== "resolved") fail(usage, 2);
  const selected = (await threads(folder)).filter(
    (t) => (!artifact || t.artifactId === artifact || t.path === artifact) && (!status || t.status === status),
  );
  process.stdout.write(json ? `${JSON.stringify(selected, null, 2)}\n` : `${selected.map(show).join("\n\n") || "No Threads."}\n`);
} else if (command === "reply") {
  const [id, ...words] = rest;
  if (!id || !words.length) fail(usage, 2);
  const body = (words.length === 1 && words[0] === "-" ? await readStdin() : words.join(" ")).trim();
  if (!body) fail("The reply is empty.", 2);
  if (!/^t[0-9a-f]{8}$/.test(id)) fail(`No Thread ${id}.`);
  const file = join(folder, THREADS_FOLDER, `${id}.md`);
  const text = await readFile(file, "utf8").catch(() => undefined);
  if (text === undefined || !parse(text)) fail(`No Thread ${id}.`);
  const reply = `<!-- comment by=agent at=${new Date().toISOString()} -->\n${escapeBody(body)}\n`;
  const next = `${text.replace(/\n*$/, "\n")}\n${reply}`;
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, next);
  await rename(temporary, file);
  process.stdout.write(`Replied in ${id}.\n`);
} else {
  fail(usage, 2);
}
