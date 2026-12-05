import { join, resolve } from "node:path";
import { listArtifacts as list, readDeclaration, type Declaration } from "$review";
import { ApiError } from "$lib/server/errors";
import type { ProductionArtifact, StartingPoint } from "$lib/productions";

// The Artifact catalog: which files in a Production folder are Artifacts, read
// from the skill package's declaration (ADR 0004). The app knows Artifact kinds
// and Review Points, never the skills' Stages. Matching declared paths to files
// lives in the skill package's review-core.mjs, shared with its review helper.

export type { Declaration };

function declarationFile() {
  return join(resolve(process.env.BORING_VIDEO_SKILLS_DIR || "resources/skills"), "boring-video", "references", "artifacts.json");
}

/** Read and check the bundled skill package's Artifact declaration. */
export async function loadDeclaration(): Promise<Declaration> {
  try {
    return await readDeclaration(declarationFile());
  } catch (error) {
    throw new ApiError(500, "PRODUCTION_DECLARATION", `Artifact declaration: ${(error as Error).message}`);
  }
}

/** The Artifacts present in a Production folder, in declaration order. */
export async function listArtifacts(
  folder: string,
  startingPoint: StartingPoint | undefined,
  declaration: Declaration,
): Promise<ProductionArtifact[]> {
  return list(folder, declaration, startingPoint);
}
