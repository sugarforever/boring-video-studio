import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ApiError } from "$lib/server/errors";
import type { ArtifactChanges, DraftComment, ProductionArtifact, Review, ReviewRequest, TextAnchor, Thread } from "$lib/productions";
import { locate } from "$lib/anchors";
import { diffHunks } from "$lib/diff";
import { loadDeclaration } from "./artifacts";
import { catalog } from "./catalog";
import { reviewMessage } from "./messages";
import type { ProductionRuntime } from "./productions";
import type { Registry } from "./registry";
import { gateReady, gateStates, keepVersion, newDraftId, newReviewId, readManifest, readRequests, readVersion, writeManifest } from "./review";
import type { ThreadService } from "./thread-service";
import { newThreadId, writeThread } from "./threads";

// Reviewing a Production the way a pull request is reviewed: Draft Comments
// collect in the user's pending Review, which is submitted with one Verdict.
// Submitting records the Review, Approvals, passed Gates, answered Review
// Requests and the Reviewed Versions in the review manifest, then tells the
// agent once. Also: the Inbox, and what changed since the Reviewed Version.

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const invalid = (message: string) => new ApiError(400, "PRODUCTION_INVALID", message);

export function reviewService(db: DatabaseSync, registry: Registry, threads: ThreadService, runtime: ProductionRuntime) {
  // The user's pending Review lives here, outside the Production folder, so the
  // agent (whose working folder that is) never acts on unsent feedback.
  db.exec(`CREATE TABLE IF NOT EXISTS draft_comments (
    id TEXT PRIMARY KEY,
    production_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    path TEXT NOT NULL,
    body TEXT NOT NULL,
    anchor TEXT,
    version TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  // The version each Draft Comment was written against, so the Reviewed
  // Version can be kept even if the agent revises the file before submission.
  db.exec(`CREATE TABLE IF NOT EXISTS draft_versions (
    production_id TEXT NOT NULL,
    digest TEXT NOT NULL,
    content TEXT NOT NULL,
    PRIMARY KEY (production_id, digest)
  )`);
  /** Forget draft versions no Draft Comment points at any more. */
  const pruneDraftVersions = (productionId: string) =>
    db
      .prepare("DELETE FROM draft_versions WHERE production_id=? AND digest NOT IN (SELECT version FROM draft_comments WHERE production_id=?)")
      .run(productionId, productionId);
  type DraftRow = { id: string; artifact_id: string; path: string; body: string; anchor: string | null; version: string; created_at: string };
  const draftsOf = (productionId: string): DraftComment[] =>
    (db.prepare("SELECT * FROM draft_comments WHERE production_id=? ORDER BY rowid").all(productionId) as DraftRow[]).map((d) => ({
      id: d.id,
      artifactId: d.artifact_id,
      path: d.path,
      body: d.body,
      ...(d.anchor ? { anchor: JSON.parse(d.anchor) as TextAnchor } : {}),
      version: d.version,
      createdAt: d.created_at,
    }));

  // One writer at a time per Production folder for the review manifest.
  const locks = new Map<string, Promise<unknown>>();
  function exclusive<T>(folder: string, work: () => Promise<T>): Promise<T> {
    const next = (locks.get(folder) ?? Promise.resolve()).catch(() => {}).then(work);
    locks.set(folder, next);
    return next;
  }

  return {
    /**
     * What changed in an Artifact since the user's Reviewed Version: the line
     * difference, and the open Threads the Revision addressed.
     */
    async changes(id: string, artifactId: string): Promise<ArtifactChanges> {
      const production = await registry.production(id);
      const { artifacts } = await catalog(production);
      const artifact = artifacts.find((a) => a.id === artifactId);
      if (!artifact) throw new ApiError(404, "PRODUCTION_NOT_FOUND", "Artifact not found");
      const reviewed = (await readManifest(production.folder)).reviewed[artifact.id];
      if (!reviewed) return { changed: false, hunks: [], addressed: [] };
      const changed = reviewed.digest !== artifact.digest;
      const before = artifact.kind === "text" ? await readVersion(production.folder, artifact.path, reviewed.digest) : undefined;
      const now = changed && before !== undefined ? await readFile(join(production.folder, artifact.path), "utf8").catch(() => undefined) : undefined;
      // A Thread is addressed when the agent replied since the Review, or its
      // words, there in the Reviewed Version, are gone now.
      const addressed: ArtifactChanges["addressed"] = [];
      for (const thread of await threads.threads(id, artifact.id)) {
        if (thread.status !== "open") continue;
        const replied = thread.comments.some((c) => c.author === "agent" && c.at > reviewed.at);
        const outdated = !!thread.outdated && (before === undefined || !!(thread.anchor && locate(before, thread.anchor)));
        if (replied || outdated) addressed.push({ threadId: thread.id, replied, outdated });
      }
      return {
        reviewedVersion: reviewed,
        current: artifact.digest,
        changed,
        kept: before !== undefined,
        hunks: changed && before !== undefined && now !== undefined ? diffHunks(before, now) : [],
        addressed,
      };
    },

    /** Everything waiting on the user: Review Requests no submitted Review has answered yet. */
    async inbox(id: string): Promise<{ requests: ReviewRequest[] }> {
      const production = await registry.production(id);
      const manifest = await readManifest(production.folder);
      return { requests: (await readRequests(production.folder)).filter((request) => !manifest.answered[request.id]) };
    },

    /** The user's pending Review (Draft Comments) and the submitted Reviews, newest last. */
    async review(id: string): Promise<{ drafts: DraftComment[]; reviews: Review[] }> {
      const production = await registry.production(id);
      return { drafts: draftsOf(id), reviews: (await readManifest(production.folder)).reviews };
    },

    /** Keep a Comment in the pending Review. Nothing reaches the agent or the Production folder. */
    async draft(id: string, input: { artifactId: string; body: string; anchor?: TextAnchor }): Promise<DraftComment> {
      const production = await registry.production(id);
      const { artifact, body, anchor } = await threads.checkComment(production, input);
      const draft: DraftComment = {
        id: newDraftId(),
        artifactId: artifact.id,
        path: artifact.path,
        body,
        ...(anchor ? { anchor } : {}),
        version: artifact.digest,
        createdAt: new Date().toISOString(),
      };
      db.prepare(
        "INSERT INTO draft_comments(id, production_id, artifact_id, path, body, anchor, version, created_at) VALUES(?,?,?,?,?,?,?,?)",
      ).run(draft.id, id, draft.artifactId, draft.path, draft.body, anchor ? JSON.stringify(anchor) : null, draft.version, draft.createdAt);
      if (artifact.kind === "text") {
        const content = await readFile(join(production.folder, artifact.path), "utf8").catch(() => undefined);
        if (content !== undefined && sha256(content) === artifact.digest)
          db.prepare("INSERT OR IGNORE INTO draft_versions(production_id, digest, content) VALUES(?,?,?)").run(id, artifact.digest, content);
      }
      return draft;
    },

    /** Discard one Draft Comment, or the whole pending Review when draftId is omitted. */
    discard(id: string, draftId?: string) {
      registry.folderOf(id);
      if (draftId === undefined) {
        db.prepare("DELETE FROM draft_comments WHERE production_id=?").run(id);
        pruneDraftVersions(id);
        return;
      }
      const { changes } = db.prepare("DELETE FROM draft_comments WHERE production_id=? AND id=?").run(id, draftId);
      if (!changes) throw new ApiError(404, "PRODUCTION_NOT_FOUND", "Draft Comment not found");
      pruneDraftVersions(id);
    },

    /**
     * Submit the pending Review with one Verdict: its Draft Comments become
     * Threads, the Review is recorded in the review manifest, and the agent gets
     * one message. Approve records an Approval for each Artifact covered, bound
     * to the version the user reviewed; nothing else creates an Approval.
     */
    async submit(
      id: string,
      input: { verdict: unknown; summary?: unknown; artifacts?: unknown },
    ): Promise<Review> {
      const production = await registry.production(id);
      const verdict = input.verdict;
      if (verdict !== "approve" && verdict !== "request_changes" && verdict !== "comment")
        throw invalid("Choose a Verdict: Approve, Request Changes or Comment only");
      if (input.summary !== undefined && typeof input.summary !== "string") throw invalid("Invalid summary");
      const summaryText = (input.summary as string | undefined)?.trim() ?? "";
      if (summaryText.length > 20000) throw invalid("Keep the summary under 20,000 characters");
      const named = input.artifacts ?? [];
      if (
        !Array.isArray(named) ||
        !named.every((a) => typeof a === "object" && a !== null && typeof a.id === "string" && typeof a.digest === "string")
      )
        throw invalid("Invalid Artifacts");

      return exclusive(production.folder, async () => {
        const drafts = draftsOf(id);
        const declaration = await loadDeclaration();
        const { artifacts } = await catalog(production);
        // What the Review covers: the Artifacts the user named, with the
        // version they saw, then any other Artifact a Draft Comment is on.
        const covered = new Map<string, { artifact: ProductionArtifact; digest: string }>();
        for (const { id: artifactId, digest } of named as { id: string; digest: string }[]) {
          const artifact = artifacts.find((a) => a.id === artifactId);
          if (!artifact) throw new ApiError(404, "PRODUCTION_NOT_FOUND", `Artifact not found: ${artifactId}`);
          covered.set(artifactId, { artifact, digest });
        }
        for (const draft of drafts) {
          if (covered.has(draft.artifactId)) continue;
          const artifact = artifacts.find((a) => a.id === draft.artifactId);
          if (!artifact) throw new ApiError(404, "PRODUCTION_NOT_FOUND", `Artifact not found: ${draft.artifactId}`);
          covered.set(draft.artifactId, { artifact, digest: draft.version });
        }
        if (!covered.size) throw invalid("Choose what this Review covers");
        if (verdict !== "approve" && !drafts.length && !summaryText)
          throw invalid("Add a Comment or a summary, or Approve");
        if (verdict === "approve")
          for (const { artifact, digest } of covered.values())
            if (digest !== artifact.digest)
              throw new ApiError(409, "PRODUCTION_STALE", `${artifact.label} changed since you reviewed it; reload it before approving`);

        const manifest = await readManifest(production.folder);
        const now = new Date().toISOString();
        const created: Thread[] = [];
        // Threads keep the order the Draft Comments were written in: each is
        // created when its Comment was written, strictly after the one before.
        let last = 0;
        for (const draft of drafts) {
          last = Math.max(Date.parse(draft.createdAt) || 0, last + 1);
          const thread: Thread = {
            id: newThreadId(),
            artifactId: draft.artifactId,
            path: draft.path,
            status: "open",
            ...(draft.anchor ? { anchor: draft.anchor } : {}),
            version: draft.version,
            createdAt: new Date(last).toISOString(),
            comments: [{ author: "user", at: now, body: draft.body }],
          };
          await writeThread(production.folder, thread);
          created.push(thread);
        }
        const review: Review = {
          id: newReviewId(),
          verdict,
          ...(summaryText ? { summary: summaryText } : {}),
          artifacts: [...covered.values()].map(({ artifact, digest }) => ({ id: artifact.id, path: artifact.path, digest })),
          threads: created.map((t) => t.id),
          submittedAt: now,
        };
        manifest.reviews.push(review);
        for (const { artifact, digest } of covered.values()) {
          manifest.reviewed[artifact.id] = { digest, at: now, reviewId: review.id };
          if (verdict !== "approve") continue;
          const inputs: Record<string, string> = {};
          for (const other of artifacts) if (artifact.inputs.includes(other.declaredId)) inputs[other.id] = other.digest;
          manifest.approvals[artifact.id] = { digest, inputs, approvedAt: now, reviewId: review.id };
        }
        // A Review Point passes for the first time once all of it is approved as it is now.
        const gates = gateStates(declaration, production.startingPoint, artifacts, manifest);
        for (const gate of Object.values(gates))
          if (!gate.passed && gateReady(gate)) {
            manifest.gates[gate.id] = { passedAt: now, reviewId: review.id };
            Object.assign(gate, { passed: true, passedAt: now });
          }
        // A Review Request is answered once every Artifact it names has been
        // reviewed since it was raised, in this Review or earlier ones.
        const answers = (await readRequests(production.folder)).filter(
          (request) =>
            !manifest.answered[request.id] &&
            request.artifacts.some((a) => covered.has(a.id)) &&
            request.artifacts.every((a) => (manifest.reviewed[a.id]?.at ?? "") >= request.createdAt),
        );
        for (const request of answers) manifest.answered[request.id] = { reviewId: review.id, at: now };
        // Keep each text Artifact's Reviewed Version, to show what changes after it.
        for (const { artifact, digest } of covered.values()) {
          if (artifact.kind !== "text") continue;
          const content =
            digest === artifact.digest
              ? await readFile(join(production.folder, artifact.path), "utf8").catch(() => undefined)
              : (db.prepare("SELECT content FROM draft_versions WHERE production_id=? AND digest=?").get(id, digest) as { content: string } | undefined)
                  ?.content;
          if (content !== undefined) await keepVersion(production.folder, artifact.path, digest, content);
        }
        await writeManifest(production.folder, manifest);
        db.prepare(`DELETE FROM draft_comments WHERE production_id=? AND id IN (${drafts.map(() => "?").join(",") || "NULL"})`).run(
          id,
          ...drafts.map((d) => d.id),
        );
        pruneDraftVersions(id);
        if (production.conversationId)
          await runtime.submit(
            production.conversationId,
            `review-${review.id}`,
            reviewMessage(review, [...covered.values()].map((c) => c.artifact), created, {
              gates: Object.values(gates),
              answers,
              labels: {
                ...Object.fromEntries(declaration.artifacts.map((d) => [d.id, d.label])),
                ...Object.fromEntries(artifacts.map((a) => [a.id, a.label])),
              },
            }),
          );
        return review;
      });
    },

  };
}
