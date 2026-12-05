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

import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MANIFEST,
  REQUESTS_FOLDER,
  formatComment,
  gateStates,
  listArtifacts,
  parseThread,
  readDeclaration,
  readThreads,
  threadPath,
} from "./review-core.mjs";

const DECLARATION = join(dirname(fileURLToPath(import.meta.url)), "..", "references", "artifacts.json");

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

function show(thread) {
  const lines = [`${thread.id}  [${thread.status}]  ${thread.path}`];
  lines.push(thread.anchor ? thread.anchor.quote.split("\n").map((l) => `  > ${l}`).join("\n") : "  (the whole Artifact)");
  for (const comment of thread.comments) {
    lines.push(`  ${comment.author} · ${comment.at}`);
    lines.push(comment.body.split("\n").map((l) => `    ${l}`).join("\n"));
  }
  return lines.join("\n");
}

/** The Production's Artifacts as the skill package declares them, with their current digests. */
async function catalog(folder) {
  const declaration = await readDeclaration(DECLARATION).catch((error) => fail(`Artifact declaration: ${error.message}`));
  const production = JSON.parse(await readFile(join(folder, "production.json"), "utf8").catch(() => "{}"));
  const startingPoint = typeof production.startingPoint === "string" ? production.startingPoint : undefined;
  return { declaration, startingPoint, artifacts: await listArtifacts(folder, declaration, startingPoint) };
}

/** The Approvals and passed Gates the app recorded in the review manifest. */
async function gateRecord(folder) {
  const text = await readFile(join(folder, MANIFEST), "utf8").catch(() => undefined);
  if (text === undefined) return { approvals: {}, gates: {} };
  const value = JSON.parse(text);
  return { approvals: value.approvals ?? {}, gates: value.gates ?? {} };
}

/** Each Review Point's Gate, as Boring Video Studio reports it. */
async function gates(folder) {
  const { declaration, startingPoint, artifacts } = await catalog(folder);
  return gateStates(declaration, startingPoint, artifacts, await gateRecord(folder));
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
  const selected = (await readThreads(folder)).filter(
    (t) => (!artifact || t.artifactId === artifact || t.path === artifact) && (!status || t.status === status),
  );
  process.stdout.write(json ? `${JSON.stringify(selected, null, 2)}\n` : `${selected.map(show).join("\n\n") || "No Threads."}\n`);
} else if (command === "reply") {
  const [id, ...words] = rest;
  if (!id || !words.length) fail(usage, 2);
  const body = (words.length === 1 && words[0] === "-" ? await readStdin() : words.join(" ")).trim();
  if (!body) fail("The reply is empty.", 2);
  if (!/^t[0-9a-f]{8}$/.test(id)) fail(`No Thread ${id}.`);
  const file = join(folder, threadPath(id));
  const text = await readFile(file, "utf8").catch(() => undefined);
  if (text === undefined || !parseThread(text)) fail(`No Thread ${id}.`);
  const reply = formatComment({ author: "agent", at: new Date().toISOString(), body });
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
  const { declaration, artifacts } = await catalog(folder).catch((error) => fail(`Cannot read the Production: ${error.message}`));
  let chosen;
  if (point) {
    if (!declaration.reviewPoints.some((p) => p.id === point)) fail(`No Review Point ${point}.`);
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
