import type { ProductionArtifacts, ProductionSummary } from "$lib/productions";
import { listArtifacts, loadDeclaration } from "./artifacts";
import { gateStates, readManifest } from "./review";

/** The Artifacts in a Production folder, each with where its review stands, and the Gates. */
export async function catalog(production: ProductionSummary): Promise<ProductionArtifacts> {
  const declaration = await loadDeclaration();
  const manifest = await readManifest(production.folder);
  const artifacts = await listArtifacts(production.folder, production.startingPoint, declaration);
  return {
    reviewPoints: declaration.reviewPoints,
    gates: gateStates(declaration, production.startingPoint, artifacts, manifest),
    artifacts: artifacts.map((artifact) => {
      const reviewed = manifest.reviewed[artifact.id];
      const approval = manifest.approvals[artifact.id];
      return {
        ...artifact,
        review: {
          ...(reviewed ? { reviewedVersion: reviewed.digest } : {}),
          // Step 1: Stale when the Artifact's own content changed.
          ...(approval ? { approval: { at: approval.approvedAt, stale: approval.digest !== artifact.digest } } : {}),
        },
      };
    }),
  };
}
