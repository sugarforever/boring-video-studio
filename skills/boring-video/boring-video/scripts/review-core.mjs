// The review files of a Production folder, read and written the same way by
// the review helper (review.mjs) and by Boring Video Studio, which imports this
// file. No dependencies, so the helper runs without the app.
// File format: ../references/review-files.md.

import { createHash } from "node:crypto";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";

export const THREADS_FOLDER = "review/threads";
export const REQUESTS_FOLDER = "review/requests";
export const MANIFEST = "review/manifest.json";
export const MANIFEST_SCHEMA = "boring-video/review@1";
export const DECLARATION_SCHEMA = "boring-video/artifacts@1";

/** @typedef {{ quote: string; prefix: string; suffix: string }} TextAnchor */
/** @typedef {{ author: "user" | "agent"; at: string; body: string }} ThreadComment */
/**
 * @typedef {{
 *   id: string; artifactId: string; path: string; status: "open" | "resolved";
 *   anchor?: TextAnchor; version: string; createdAt: string; comments: ThreadComment[];
 * }} Thread
 */
/** @typedef {"text" | "composition" | "audio" | "video" | "image" | "record"} ArtifactKind */
/** @typedef {{ id: string; label: string }} ReviewPoint */
/**
 * @typedef {{
 *   id: string; label: string; path: string; kind: ArtifactKind; inputs: string[];
 *   reviewPoint: string | null; startingPoints: string[];
 * }} DeclaredArtifact
 */
/** @typedef {{ reviewPoints: ReviewPoint[]; artifacts: DeclaredArtifact[] }} Declaration */
/**
 * @typedef {{
 *   id: string; declaredId: string; label: string; path: string; kind: ArtifactKind;
 *   inputs: string[]; reviewPoint: string | null; digest: string;
 * }} Artifact
 */
/**
 * The parts of the review manifest a Gate reads; the app keeps the rest.
 * @typedef {{
 *   approvals: Record<string, { digest: string }>;
 *   gates: Record<string, { passedAt: string }>;
 * }} GateRecord
 */
/**
 * @typedef {{
 *   id: string; label: string; passed: boolean; passedAt?: string;
 *   artifacts: { id: string; path: string; approval: "none" | "current" | "stale" }[];
 *   missing: string[];
 * }} GateState
 */

// --- Threads ---------------------------------------------------------------

const MARKER = /^<!-- comment by=(user|agent) at=(\S+) -->$/;

/** A body line that would read as a comment marker gets one more leading backslash. */
const escapeBody = (/** @type {string} */ body) =>
  body
    .split("\n")
    .map((line) => (/^\\*<!-- comment /.test(line) ? `\\${line}` : line))
    .join("\n");
const unescapeBody = (/** @type {string} */ body) =>
  body
    .split("\n")
    .map((line) => (/^\\+<!-- comment /.test(line) ? line.slice(1) : line))
    .join("\n");

export const threadPath = (/** @type {string} */ id) => `${THREADS_FOLDER}/${id}.md`;

/** One Comment as it is written in a Thread file. */
export function formatComment(/** @type {ThreadComment} */ comment) {
  return `<!-- comment by=${comment.author} at=${comment.at} -->\n${escapeBody(comment.body.trim())}\n`;
}

/** A whole Thread file. Every front-matter value is JSON. */
export function formatThread(/** @type {Thread} */ thread) {
  /** @type {[string, unknown][]} */
  const front = [
    ["id", thread.id],
    ["artifact", thread.artifactId],
    ["path", thread.path],
    ["status", thread.status],
    ["version", thread.version],
    ["created", thread.createdAt],
    ...(thread.anchor
      ? /** @type {[string, unknown][]} */ ([
          ["quote", thread.anchor.quote],
          ["prefix", thread.anchor.prefix],
          ["suffix", thread.anchor.suffix],
        ])
      : []),
  ];
  const comments = thread.comments.map(formatComment);
  return `---\n${front.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n\n${comments.join("\n")}`;
}

/**
 * Parse a Thread file; undefined when it is not one.
 * @param {string} text
 * @returns {Thread | undefined}
 */
export function parseThread(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") return;
  const end = lines.indexOf("---", 1);
  if (end < 0) return;
  /** @type {Record<string, unknown>} */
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
  if (["id", "artifact", "path", "status", "version", "created"].some((key) => typeof front[key] !== "string")) return;
  if (front.status !== "open" && front.status !== "resolved") return;
  /** @type {ThreadComment[]} */
  const comments = [];
  /** @type {{ author: "user" | "agent"; at: string; lines: string[] } | undefined} */
  let current;
  const flush = () => {
    if (current) comments.push({ author: current.author, at: current.at, body: unescapeBody(current.lines.join("\n").trim()) });
  };
  for (const line of lines.slice(end + 1)) {
    const marker = MARKER.exec(line);
    if (marker) {
      flush();
      current = { author: /** @type {"user" | "agent"} */ (marker[1]), at: marker[2], lines: [] };
    } else current?.lines.push(line);
  }
  flush();
  return {
    id: /** @type {string} */ (front.id),
    artifactId: /** @type {string} */ (front.artifact),
    path: /** @type {string} */ (front.path),
    status: front.status,
    ...(typeof front.quote === "string"
      ? {
          anchor: {
            quote: front.quote,
            prefix: typeof front.prefix === "string" ? front.prefix : "",
            suffix: typeof front.suffix === "string" ? front.suffix : "",
          },
        }
      : {}),
    version: /** @type {string} */ (front.version),
    createdAt: /** @type {string} */ (front.created),
    comments,
  };
}

/**
 * Every Thread in a Production folder, oldest first. Unreadable files are skipped.
 * @param {string} folder
 */
export async function readThreads(folder) {
  const directory = join(folder, THREADS_FOLDER);
  const names = await readdir(directory).catch(() => /** @type {string[]} */ ([]));
  /** @type {Thread[]} */
  const threads = [];
  for (const name of names.filter((n) => /^t[0-9a-f]{8}\.md$/.test(n))) {
    const thread = parseThread(await readFile(join(directory, name), "utf8").catch(() => ""));
    if (thread && `${thread.id}.md` === name) threads.push(thread);
  }
  return threads.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

// --- Artifacts -------------------------------------------------------------

const KINDS = new Set(["text", "composition", "audio", "video", "image", "record"]);

/**
 * Check the skill package's Artifact declaration (references/artifacts.json).
 * Throws an Error saying what is wrong.
 * @param {any} value
 * @returns {Declaration}
 */
export function checkDeclaration(value) {
  if (value?.schema !== DECLARATION_SCHEMA || !Array.isArray(value.reviewPoints) || !Array.isArray(value.artifacts))
    throw Error(`expected ${DECLARATION_SCHEMA}`);
  /** @type {ReviewPoint[]} */
  const reviewPoints = value.reviewPoints.map((/** @type {any} */ point) => {
    if (typeof point?.id !== "string" || typeof point?.label !== "string") throw Error("bad Review Point");
    return { id: point.id, label: point.label };
  });
  const pointIds = new Set(reviewPoints.map((point) => point.id));
  /** @type {DeclaredArtifact[]} */
  const artifacts = value.artifacts.map((/** @type {any} */ item) => {
    const ok =
      typeof item?.id === "string" &&
      typeof item.label === "string" &&
      typeof item.path === "string" &&
      KINDS.has(item.kind) &&
      Array.isArray(item.inputs) &&
      (item.reviewPoint === null || pointIds.has(item.reviewPoint)) &&
      Array.isArray(item.startingPoints) &&
      !item.path.split("/").some((/** @type {string} */ part) => !part || part === "." || part === "..");
    if (!ok) throw Error(`bad Artifact ${JSON.stringify(item?.id)}`);
    return item;
  });
  return { reviewPoints, artifacts };
}

/**
 * Read and check a declaration file. Throws an Error saying what is wrong.
 * @param {string} file
 */
export async function readDeclaration(file) {
  let value;
  try {
    value = JSON.parse(await readFile(file, "utf8"));
  } catch {
    throw Error("missing or not JSON");
  }
  return checkDeclaration(value);
}

/**
 * Each file matching a declared path, with what its `*` matched.
 * @param {string} folder
 * @param {string} pattern
 */
async function expand(folder, pattern) {
  const segments = pattern.split("/");
  /** @type {{ path: string; captured: string[] }[]} */
  let found = [{ path: "", captured: [] }];
  for (const [index, segment] of segments.entries()) {
    const last = index === segments.length - 1;
    /** @type {typeof found} */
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

/**
 * The real path of a file inside the folder, or undefined: also refuses
 * symlinks that point outside it.
 * @param {string} folder
 * @param {string} path
 */
async function inside(folder, path) {
  try {
    const root = await realpath(folder);
    const real = await realpath(join(root, path));
    if (!real.startsWith(root + sep) || !(await stat(real)).isFile()) return undefined;
    return real;
  } catch {
    return undefined;
  }
}

/**
 * The Artifacts present in a Production folder, in declaration order, with
 * the SHA-256 of each file as its digest.
 * @param {string} folder
 * @param {Declaration} declaration
 * @param {string | undefined} startingPoint
 */
export async function listArtifacts(folder, declaration, startingPoint) {
  /** @type {Artifact[]} */
  const result = [];
  for (const declared of declaration.artifacts) {
    if (startingPoint && !declared.startingPoints.includes(startingPoint)) continue;
    for (const match of await expand(folder, declared.path)) {
      const real = await inside(folder, match.path);
      const bytes = real && (await readFile(real).catch(() => undefined));
      if (!bytes) continue;
      const suffix = match.captured.join("/");
      result.push({
        id: suffix ? `${declared.id}:${suffix}` : declared.id,
        declaredId: declared.id,
        label: suffix ? `${declared.label} ${suffix}` : declared.label,
        path: match.path,
        kind: declared.kind,
        inputs: declared.inputs,
        reviewPoint: declared.reviewPoint,
        digest: createHash("sha256").update(bytes).digest("hex"),
      });
    }
  }
  return result;
}

// --- Gates -----------------------------------------------------------------

/**
 * Each Review Point's Gate: passed once the user approved every Artifact
 * declared for it (recorded in the manifest, and never closed again), with
 * where each present Artifact's Approval stands and which declared Artifacts
 * are missing.
 * @param {Declaration} declaration
 * @param {string | undefined} startingPoint
 * @param {Pick<Artifact, "id" | "declaredId" | "path" | "reviewPoint" | "digest">[]} artifacts
 * @param {GateRecord} manifest
 * @returns {GateState[]}
 */
export function gateStates(declaration, startingPoint, artifacts, manifest) {
  return declaration.reviewPoints.map((point) => {
    const declared = declaration.artifacts.filter(
      (d) => d.reviewPoint === point.id && (!startingPoint || d.startingPoints.includes(startingPoint)),
    );
    const present = artifacts.filter((a) => a.reviewPoint === point.id);
    const passed = manifest.gates[point.id];
    return {
      id: point.id,
      label: point.label,
      passed: !!passed,
      ...(passed ? { passedAt: passed.passedAt } : {}),
      artifacts: present.map((a) => {
        const approval = manifest.approvals[a.id];
        return {
          id: a.id,
          path: a.path,
          approval: /** @type {const} */ (!approval ? "none" : approval.digest === a.digest ? "current" : "stale"),
        };
      }),
      missing: declared.filter((d) => !present.some((a) => a.declaredId === d.id)).map((d) => d.id),
    };
  });
}

/**
 * Whether a Review Point may be passed now: every declared Artifact present and approved as it is.
 * @param {GateState} gate
 */
export function gateReady(gate) {
  return !gate.missing.length && gate.artifacts.length > 0 && gate.artifacts.every((a) => a.approval === "current");
}
