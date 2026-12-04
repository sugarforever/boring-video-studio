import type { Component } from "svelte";
import type { ArtifactKind, DraftComment, ProductionArtifact, TextAnchor, Thread } from "$lib/productions";
import TextViewer from "./TextViewer.svelte";
import UnsupportedViewer from "./UnsupportedViewer.svelte";

// One viewer per Artifact kind (ADR 0004: the app knows Artifact kinds, not
// stages). A new kind adds its viewer here; the Artifact view around it, the
// Comment composer and the Threads stay the same.

/** What every viewer is given. */
export type ViewerProps = {
  productionId: string;
  artifact: ProductionArtifact;
  /** The Artifact's file, as the app serves it. */
  fileUrl: string;
  threads: Thread[];
  /** Draft Comments on this Artifact in the user's pending Review. */
  drafts: DraftComment[];
  /** Which Threads the list shows; resolved Threads are highlighted only when it shows them. */
  filter: "open" | "resolved" | "outdated" | "all";
  focused?: string;
  /** A Comment is being written: drop any selection offered for commenting. */
  composing: boolean;
  /** Start a Comment on what the user selected. */
  oncompose: (anchor: TextAnchor) => void;
  onfocus: (threadId: string) => void;
  /** Which anchored Threads are found in the Artifact as shown; undefined until it is shown. */
  onlocate: (found: Set<string> | undefined) => void;
  onerror: (message: string) => void;
};

const VIEWERS: Partial<Record<ArtifactKind, Component<ViewerProps>>> = {
  text: TextViewer,
};

export const viewerFor = (kind: ArtifactKind): Component<ViewerProps> => VIEWERS[kind] ?? UnsupportedViewer;
