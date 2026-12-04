import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ApiError } from "$lib/server/errors";
import { resolveInside } from "$lib/server/shared/files";
import type { ArtifactKind, ProductionArtifact, ReviewPoint, StartingPoint } from "$lib/productions";

// The Artifact catalog: which files in a Production folder are Artifacts, read
// from the skill package's declaration (ADR 0004). The app knows Artifact kinds
// and Review Points, never the skills' Stages.

type Declared = {
  id: string;
  label: string;
  path: string;
  kind: ArtifactKind;
  inputs: string[];
  reviewPoint: string | null;
  startingPoints: StartingPoint[];
};
export type Declaration = { reviewPoints: ReviewPoint[]; artifacts: Declared[] };

const SCHEMA = "boring-video/artifacts@1";
const KINDS = new Set(["text", "composition", "audio", "video", "image", "record"]);

function declarationFile() {
  return join(resolve(process.env.BORING_VIDEO_SKILLS_DIR || "resources/skills"), "boring-video", "references", "artifacts.json");
}

const broken = (message: string) => new ApiError(500, "PRODUCTION_DECLARATION", `Artifact declaration: ${message}`);

/** Read and check the bundled skill package's Artifact declaration. */
export async function loadDeclaration(): Promise<Declaration> {
  let value: any;
  try {
    value = JSON.parse(await readFile(declarationFile(), "utf8"));
  } catch {
    throw broken("missing or not JSON");
  }
  if (value?.schema !== SCHEMA || !Array.isArray(value.reviewPoints) || !Array.isArray(value.artifacts))
    throw broken(`expected ${SCHEMA}`);
  const reviewPoints: ReviewPoint[] = value.reviewPoints.map((point: any) => {
    if (typeof point?.id !== "string" || typeof point?.label !== "string") throw broken("bad Review Point");
    return { id: point.id, label: point.label };
  });
  const pointIds = new Set(reviewPoints.map((point) => point.id));
  const artifacts: Declared[] = value.artifacts.map((item: any) => {
    const ok =
      typeof item?.id === "string" &&
      typeof item.label === "string" &&
      typeof item.path === "string" &&
      KINDS.has(item.kind) &&
      Array.isArray(item.inputs) &&
      (item.reviewPoint === null || pointIds.has(item.reviewPoint)) &&
      Array.isArray(item.startingPoints) &&
      !item.path.split("/").some((part: string) => !part || part === "." || part === "..");
    if (!ok) throw broken(`bad Artifact ${JSON.stringify(item?.id)}`);
    return item as Declared;
  });
  return { reviewPoints, artifacts };
}

/** Each file matching a declared path, with what its `*` matched. */
async function expand(folder: string, pattern: string): Promise<{ path: string; captured: string[] }[]> {
  const segments = pattern.split("/");
  let found: { path: string; captured: string[] }[] = [{ path: "", captured: [] }];
  for (const [index, segment] of segments.entries()) {
    const last = index === segments.length - 1;
    const next: typeof found = [];
    for (const prefix of found) {
      if (!segment.includes("*")) {
        next.push({ path: prefix.path ? `${prefix.path}/${segment}` : segment, captured: prefix.captured });
        continue;
      }
      const matcher = new RegExp(
        `^${segment.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("([^/]+)")}$`,
      );
      const entries = await readdir(join(folder, prefix.path), { withFileTypes: true }).catch(() => []);
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (last ? !entry.isFile() : !entry.isDirectory()) continue;
        const match = matcher.exec(entry.name);
        if (!match) continue;
        next.push({
          path: prefix.path ? `${prefix.path}/${entry.name}` : entry.name,
          captured: [...prefix.captured, ...match.slice(1)],
        });
      }
    }
    found = next;
  }
  return found;
}

/** The Artifacts present in a Production folder, in declaration order. */
export async function listArtifacts(
  folder: string,
  startingPoint: StartingPoint | undefined,
  declaration: Declaration,
): Promise<ProductionArtifact[]> {
  const result: ProductionArtifact[] = [];
  for (const declared of declaration.artifacts) {
    if (startingPoint && !declared.startingPoints.includes(startingPoint)) continue;
    for (const match of await expand(folder, declared.path)) {
      // Containment also refuses symlinks that point outside the folder.
      const real = await resolveInside(folder, match.path).catch(() => undefined);
      if (!real) continue;
      const bytes = await readFile(real).catch(() => undefined);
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
