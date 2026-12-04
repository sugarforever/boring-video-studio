// The review manifest: the Production's submitted Reviews, Approvals and
// Reviewed Versions, in one JSON file in the Production folder (ADR 0002). The
// app is its only writer; agents read it. Format:
// skills/boring-video/boring-video/references/review-files.md.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { ApiError } from "$lib/server/errors";
import type { Approval, Review } from "$lib/productions";

export const MANIFEST = "review/manifest.json";
const SCHEMA = "boring-video/review@1";

export type Manifest = {
  schema: typeof SCHEMA;
  reviews: Review[];
  /** By Artifact id. Only the user's Approve writes here. */
  approvals: Record<string, Approval>;
  /** The Reviewed Version of each Artifact, by Artifact id. */
  reviewed: Record<string, { digest: string; at: string; reviewId: string }>;
};

const empty = (): Manifest => ({ schema: SCHEMA, reviews: [], approvals: {}, reviewed: {} });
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
  return value as Manifest;
}

export async function writeManifest(folder: string, manifest: Manifest) {
  const file = join(folder, MANIFEST);
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(temporary, file);
}

export const newReviewId = () => `r${randomBytes(4).toString("hex")}`;
export const newDraftId = () => `d${randomBytes(4).toString("hex")}`;
