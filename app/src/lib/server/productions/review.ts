// The review manifest: the Production's submitted Reviews, Approvals and
// Reviewed Versions, in one JSON file in the Production folder (ADR 0002). The
// app is its only writer; agents read it. Format:
// skills/boring-video/boring-video/references/review-files.md.

import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { dirname, extname, join } from "node:path";
import { ApiError } from "$lib/server/errors";
import type { Approval, GateState, ProductionArtifact, Review, ReviewRequest } from "$lib/productions";
import type { Declaration } from "./artifacts";

export const MANIFEST = "review/manifest.json";
const SCHEMA = "boring-video/review@1";

export type Manifest = {
  schema: typeof SCHEMA;
  reviews: Review[];
  /** By Artifact id. Written on the user's Approve or Use as is import. */
  approvals: Record<string, Approval>;
  /** The Reviewed Version of each Artifact, by Artifact id. */
  reviewed: Record<string, { digest: string; at: string; reviewId: string }>;
  /** Review Points passed for the first time, by Review Point id. Never removed. */
  gates: Record<string, { passedAt: string; reviewId: string }>;
  /** Review Requests a submitted Review answered, by Request id. */
  answered: Record<string, { reviewId: string; at: string }>;
};

const empty = (): Manifest => ({ schema: SCHEMA, reviews: [], approvals: {}, reviewed: {}, gates: {}, answered: {} });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export async function readManifest(folder: string): Promise<Manifest> {
  let text: string;
  try {
    text = await readFile(join(folder, MANIFEST), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return empty();
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  // Never overwrite a manifest we cannot read: the review history would be lost.
  if (!isRecord(value) || value.schema !== SCHEMA || !Array.isArray(value.reviews) || !isRecord(value.approvals) || !isRecord(value.reviewed))
    throw new ApiError(500, "PRODUCTION_REVIEW_UNREADABLE", `${MANIFEST} is not a review manifest; fix or move it to continue`);
  if ((value.gates !== undefined && !isRecord(value.gates)) || (value.answered !== undefined && !isRecord(value.answered)))
    throw new ApiError(500, "PRODUCTION_REVIEW_UNREADABLE", `${MANIFEST} is not a review manifest; fix or move it to continue`);
  return { ...(value as Manifest), gates: (value.gates as Manifest["gates"]) ?? {}, answered: (value.answered as Manifest["answered"]) ?? {} };
}

export async function writeManifest(folder: string, manifest: Manifest) {
  const file = join(folder, MANIFEST);
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(temporary, file);
}

/**
 * The content of each Reviewed Version of a text Artifact, so the difference
 * can be shown after the file changes. One file per version, named by its
 * SHA-256 and the Artifact's extension.
 */
export const VERSIONS_FOLDER = "review/versions";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const versionFile = (folder: string, digest: string, path: string) =>
  join(folder, VERSIONS_FOLDER, `${digest}${extname(path) || ".txt"}`);

/** Keep a version's content; it must match its digest. Kept versions never change. */
export async function keepVersion(folder: string, path: string, digest: string, content: string) {
  if (!/^[0-9a-f]{64}$/.test(digest) || sha256(content) !== digest) return false;
  const file = versionFile(folder, digest, path);
  if (await readFile(file).then(() => true, () => false)) return true;
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, file);
  return true;
}

/** A kept version's content, or undefined when it was not kept or no longer matches. */
export async function readVersion(folder: string, path: string, digest: string) {
  if (!/^[0-9a-f]{64}$/.test(digest)) return undefined;
  const content = await readFile(versionFile(folder, digest, path), "utf8").catch(() => undefined);
  return content !== undefined && sha256(content) === digest ? content : undefined;
}

export const newReviewId = () => `r${randomBytes(4).toString("hex")}`;
export const newDraftId = () => `d${randomBytes(4).toString("hex")}`;

/** Review Requests are written by the agent through the review helper, one file each. */
export const REQUESTS_FOLDER = "review/requests";

/** Every well-formed Review Request in the Production, oldest first. */
export async function readRequests(folder: string): Promise<ReviewRequest[]> {
  const directory = join(folder, REQUESTS_FOLDER);
  const names = await readdir(directory).catch(() => [] as string[]);
  const requests: ReviewRequest[] = [];
  for (const name of names.filter((n) => /^q[0-9a-f]{8}\.json$/.test(n))) {
    const value: unknown = await readFile(join(directory, name), "utf8")
      .then((text) => JSON.parse(text))
      .catch(() => undefined);
    if (
      !isRecord(value) ||
      `${value.id}.json` !== name ||
      typeof value.createdAt !== "string" ||
      (value.note !== undefined && typeof value.note !== "string") ||
      !Array.isArray(value.artifacts) ||
      !value.artifacts.every((a) => isRecord(a) && typeof a.id === "string" && typeof a.path === "string" && typeof a.digest === "string")
    )
      continue;
    requests.push({
      id: value.id as string,
      artifacts: (value.artifacts as Record<string, string>[]).map((a) => ({ id: a.id, path: a.path, digest: a.digest })),
      ...(value.note ? { note: value.note as string } : {}),
      createdAt: value.createdAt,
    });
  }
  return requests.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/**
 * Each Review Point's Gate. The skill package's review helper computes the same
 * thing from the same files for agents (scripts/review.mjs).
 */
export function gateStates(
  declaration: Declaration,
  startingPoint: string | undefined,
  artifacts: ProductionArtifact[],
  manifest: Manifest,
): Record<string, GateState> {
  const gates: Record<string, GateState> = {};
  for (const point of declaration.reviewPoints) {
    const declared = declaration.artifacts.filter(
      (d) => d.reviewPoint === point.id && (!startingPoint || d.startingPoints.includes(startingPoint as never)),
    );
    const present = artifacts.filter((a) => a.reviewPoint === point.id);
    const passed = manifest.gates[point.id];
    gates[point.id] = {
      id: point.id,
      label: point.label,
      passed: !!passed,
      ...(passed ? { passedAt: passed.passedAt } : {}),
      artifacts: present.map((a) => {
        const approval = manifest.approvals[a.id];
        return { id: a.id, path: a.path, approval: !approval ? "none" : approval.digest === a.digest ? "current" : "stale" };
      }),
      missing: declared.filter((d) => !present.some((a) => a.declaredId === d.id)).map((d) => d.id),
    };
  }
  return gates;
}

/** Whether a Review Point may be passed now: every declared Artifact present and approved as it is. */
export function gateReady(gate: GateState) {
  return !gate.missing.length && gate.artifacts.length > 0 && gate.artifacts.every((a) => a.approval === "current");
}
