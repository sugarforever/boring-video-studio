// Shared shapes for the Production mode (docs/contexts/production/GLOSSARY.md).

import type { DiffHunk } from "$lib/diff";

/** Where a Production begins. */
export type StartingPoint = "topic" | "article";
export type ArticleImport = "use-as-is" | "adapt-first";

export type ProductionSummary = {
  id: string;
  title: string;
  /** Missing for a folder opened as a Production without a recorded Starting Point. */
  startingPoint?: StartingPoint;
  /** The Production's folder: all its facts, and the agent's working folder. */
  folder: string;
  /** Missing until the Production is opened again after its index was rebuilt. */
  conversationId?: string;
  createdAt: string;
};

/** How the app shows an Artifact (ADR 0004). */
export type ArtifactKind = "text" | "composition" | "audio" | "video" | "image" | "record";

export type ReviewPoint = { id: string; label: string };

/** One Artifact present in a Production folder, as the skill package declares it. */
export type ProductionArtifact = {
  /** The declared id, plus what a `*` in its path matched: `topic`, `scene:s01`. */
  id: string;
  declaredId: string;
  label: string;
  /** Relative to the Production folder. */
  path: string;
  kind: ArtifactKind;
  inputs: string[];
  /** Null for an Intermediate Artifact. */
  reviewPoint: string | null;
  /** SHA-256 of the file: its current version. */
  digest: string;
  /** Where the user's review of it stands, from the review manifest. */
  review?: ArtifactReview;
};

/** What a Review concludes. */
export type Verdict = "approve" | "request_changes" | "comment";

export const VERDICT_LABELS: Record<Verdict, string> = {
  approve: "Approve",
  request_changes: "Request Changes",
  comment: "Comment only",
};

/** A Comment waiting in the user's pending Review. Never seen by the agent until submitted. */
export type DraftComment = {
  id: string;
  artifactId: string;
  path: string;
  body: string;
  anchor?: TextAnchor;
  /** Digest of the Artifact version the Comment was written against. */
  version: string;
  createdAt: string;
};

/** A submitted Review, as the review manifest records it. */
export type Review = {
  id: string;
  verdict: Verdict;
  summary?: string;
  /** Each Artifact the Review covered, with the version the user reviewed. */
  artifacts: { id: string; path: string; digest: string }[];
  /** The Threads its Draft Comments became. */
  threads: string[];
  submittedAt: string;
};

/** An Approval binds to the version the user reviewed or imported as is. */
export type Approval = {
  digest: string;
  /** Digests of the Artifacts it was built from, by Artifact id, at the time of Approval. */
  inputs: Record<string, string>;
  approvedAt: string;
} & ({ reviewId: string; source?: never } | { source: "user-provided"; reviewId?: never });

/** The agent's notice that Artifacts are ready for review, raised with the review helper. */
export type ReviewRequest = {
  id: string;
  /** The Artifacts to review, with their version when the Request was raised. */
  artifacts: { id: string; path: string; digest: string }[];
  note?: string;
  createdAt: string;
};

/**
 * Whether the agent may move past a Review Point for the first time: passed
 * once every Artifact declared for it is present and has a current Approval,
 * and passed for good after that (Gates never block Revisions).
 */
export type GateState = {
  id: string;
  label: string;
  passed: boolean;
  passedAt?: string;
  /** The Review Point's Artifacts present now, and where each one's Approval stands. */
  artifacts: { id: string; path: string; approval: "current" | "stale" | "none" }[];
  /** Declared Artifacts of the Review Point that do not exist yet. */
  missing: string[];
};

export type ArtifactReview = {
  /** Digest of the version the user last submitted a Review on. */
  reviewedVersion?: string;
  /** Stale when the Artifact changed since it was approved. */
  approval?: { at: string; stale: boolean };
};

export type ProductionArtifacts = {
  reviewPoints: ReviewPoint[];
  artifacts: ProductionArtifact[];
  /** Each Review Point's Gate, by Review Point id. */
  gates: Record<string, GateState>;
};

/**
 * What changed in an Artifact since the user's Reviewed Version: the line
 * difference, and the open Threads the Revision addressed (the agent replied
 * since that Review, or the quoted words are gone).
 */
export type ArtifactChanges = {
  /** Missing when the user never reviewed the Artifact. */
  reviewedVersion?: { digest: string; at: string; reviewId: string };
  current?: string;
  changed: boolean;
  /** Whether the Reviewed Version's content is kept, so the difference can be shown. */
  kept?: boolean;
  hunks: DiffHunk[];
  addressed: { threadId: string; replied: boolean; outdated: boolean }[];
};

/** Where a text Comment points: the quoted words of the Markdown source, with context. */
export type TextAnchor = { quote: string; prefix: string; suffix: string };

export type ThreadComment = { author: "user" | "agent"; at: string; body: string };

/** A Comment and the replies under it, stored as one file in the Production folder. */
export type Thread = {
  id: string;
  artifactId: string;
  /** The Artifact's file, relative to the Production folder. */
  path: string;
  /** Only the user resolves or reopens a Thread. */
  status: "open" | "resolved";
  /** Missing for a Comment on the Artifact as a whole. */
  anchor?: TextAnchor;
  /** Digest of the Artifact version the Comment was written against. */
  version: string;
  /**
   * When listed: true when the quoted words are no longer in the current
   * Artifact (the Anchor keeps the words it was written against). Not stored.
   */
  outdated?: boolean;
  /** When listed and not Outdated: where the quoted words are in the current source. Not stored. */
  at?: { start: number; end: number };
  createdAt: string;
  comments: ThreadComment[];
};
