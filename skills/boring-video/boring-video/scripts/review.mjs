#!/usr/bin/env node
// Review helper for a Boring Video Production folder. Agents use it to read the
// user's Threads and reply in them, to check whether a Review Point's Gate has
// passed, and to raise Review Requests. Boring Video Studio reads and writes the
// same files. Run it from the Production folder (or pass --folder). No dependencies.
//
//   node review.mjs threads [--json] [--artifact <id or path>] [--status open|resolved]
//   node review.mjs reply <thread-id> <reply text>        (use "-" to read the reply from stdin)
//   node review.mjs gates [--json]
//   node review.mjs request <artifact id or path>... [--note <text>]
//   node review.mjs request --review-point <id> [--note <text>]
//
// Only the user resolves Threads and approves Artifacts, so there is no resolve
// or approve command. File format: references/review-files.md.
// Exit codes: 0 done, 1 failed, 2 usage.

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const THREADS_FOLDER = "review/threads";
const REQUESTS_FOLDER = "review/requests";
const MANIFEST = "review/manifest.json";
const DECLARATION = join(dirname(fileURLToPath(import.meta.url)), "..", "references", "artifacts.json");
const MARKER = /^<!-- comment by=(user|agent) at=(\S+) -->$/;

const usage = `Usage:
  review.mjs threads [--json] [--artifact <id or path>] [--status open|resolved] [--folder <dir>]
  review.mjs reply <thread-id> <reply text | -> [--folder <dir>]
  review.mjs gates [--json] [--folder <dir>]
  review.mjs request <artifact id or path>... [--note <text>] [--folder <dir>]
  review.mjs request --review-point <id> [--note <text>] [--folder <dir>]`;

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

/** Each file matching a declared path, with what its `*` matched (as Boring Video Studio matches them). */
async function expand(folder, pattern) {
  const segments = pattern.split("/");
  let found = [{ path: "", captured: [] }];
  for (const [index, segment] of segments.entries()) {
    const last = index === segments.length - 1;
    const next = [];
    for (const prefix of found) {
      if (!segment.includes("*")) {
        next.push({ path: prefix.path ? `${prefix.path}/${segment}` : segment, captured: prefix.captured });
        continue;
      }
      const matcher = new RegExp(`^${segment.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("([^/]+)")}$`);
      const entries = await readdir(join(folder, prefix.path), { withFileTypes: true }).catch(() => []);
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (last ? !entry.isFile() : !entry.isDirectory()) continue;
        const match = matcher.exec(entry.name);
        if (match) next.push({ path: prefix.path ? `${prefix.path}/${entry.name}` : entry.name, captured: [...prefix.captured, ...match.slice(1)] });
      }
    }
    found = next;
  }
  return found;
}

/** The Production's Artifacts as the skill package declares them, with their current digests. */
async function catalog(folder) {
  const declaration = JSON.parse(await readFile(DECLARATION, "utf8"));
  const production = JSON.parse(await readFile(join(folder, "production.json"), "utf8").catch(() => "{}"));
  const startingPoint = typeof production.startingPoint === "string" ? production.startingPoint : undefined;
  const declared = declaration.artifacts.filter((d) => !startingPoint || d.startingPoints.includes(startingPoint));
  const artifacts = [];
  for (const d of declared)
    for (const match of await expand(folder, d.path)) {
      const bytes = await readFile(join(folder, match.path)).catch(() => undefined);
      if (!bytes) continue;
      const suffix = match.captured.join("/");
      artifacts.push({
        id: suffix ? `${d.id}:${suffix}` : d.id,
        declaredId: d.id,
        label: suffix ? `${d.label} ${suffix}` : d.label,
        path: match.path,
        reviewPoint: d.reviewPoint,
        digest: createHash("sha256").update(bytes).digest("hex"),
      });
    }
  return { reviewPoints: declaration.reviewPoints, declared, artifacts };
}

async function manifest(folder) {
  const text = await readFile(join(folder, MANIFEST), "utf8").catch(() => undefined);
  if (text === undefined) return { approvals: {}, gates: {}, answered: {} };
  const value = JSON.parse(text);
  return { approvals: value.approvals ?? {}, gates: value.gates ?? {}, answered: value.answered ?? {} };
}

/**
 * Each Review Point's Gate, as Boring Video Studio reports it: passed once the
 * user approved every Artifact declared for it (recorded in the manifest, and
 * never closed again), with where each present Artifact's Approval stands.
 */
async function gates(folder) {
  const { reviewPoints, declared, artifacts } = await catalog(folder);
  const record = await manifest(folder);
  return reviewPoints.map((point) => {
    const present = artifacts.filter((a) => a.reviewPoint === point.id);
    const passed = record.gates[point.id];
    return {
      id: point.id,
      label: point.label,
      passed: !!passed,
      ...(passed ? { passedAt: passed.passedAt } : {}),
      artifacts: present.map((a) => {
        const approval = record.approvals[a.id];
        return { id: a.id, path: a.path, approval: !approval ? "none" : approval.digest === a.digest ? "current" : "stale" };
      }),
      missing: declared.filter((d) => d.reviewPoint === point.id && !present.some((a) => a.declaredId === d.id)).map((d) => d.id),
    };
  });
}

function showGates(list) {
  const said = { current: "approved", stale: "Approval Stale", none: "not approved" };
  return list
    .map((gate) =>
      [
        `${gate.label}: ${gate.passed ? "passed" : "closed"}`,
        ...gate.artifacts.map((a) => `  ${a.id}  ${a.path}  ${said[a.approval]}`),
        ...(gate.missing.length ? [`  missing: ${gate.missing.join(", ")}`] : []),
      ].join("\n"),
    )
    .join("\n");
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
} else if (command === "gates") {
  const json = flag("--json");
  if (args.length !== 1) fail(usage, 2);
  const list = await gates(folder).catch((error) => fail(`Cannot read the Production: ${error.message}`));
  process.stdout.write(json ? `${JSON.stringify(list, null, 2)}\n` : `${showGates(list)}\n`);
} else if (command === "request") {
  const note = option("--note");
  const point = option("--review-point");
  const named = args.slice(1);
  if (point ? named.length : !named.length) fail(usage, 2);
  const { reviewPoints, artifacts } = await catalog(folder).catch((error) => fail(`Cannot read the Production: ${error.message}`));
  let chosen;
  if (point) {
    if (!reviewPoints.some((p) => p.id === point)) fail(`No Review Point ${point}.`);
    chosen = artifacts.filter((a) => a.reviewPoint === point);
    if (!chosen.length) fail(`Nothing to review in ${point} yet.`);
  } else {
    chosen = [];
    for (const name of named) {
      const artifact = artifacts.find((a) => a.id === name || a.path === name);
      if (!artifact) fail(`No Artifact ${name} in this Production.`);
      if (!chosen.includes(artifact)) chosen.push(artifact);
    }
  }
  const request = {
    id: `q${randomBytes(4).toString("hex")}`,
    artifacts: chosen.map((a) => ({ id: a.id, path: a.path, digest: a.digest })),
    ...(note?.trim() ? { note: note.trim() } : {}),
    createdAt: new Date().toISOString(),
  };
  const file = join(folder, REQUESTS_FOLDER, `${request.id}.json`);
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify(request, null, 2)}\n`);
  await rename(temporary, file);
  process.stdout.write(
    `Raised Review Request ${request.id} for ${chosen.map((a) => a.label).join(", ")}. Stop and wait for the user's Review.\n\nGates:\n${showGates(await gates(folder))}\n`,
  );
} else {
  fail(usage, 2);
}
