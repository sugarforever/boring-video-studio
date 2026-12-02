import { z } from "zod";

// The cut-project.json contract written by the video-cut skill
// (skills/boring-video/video-cut/references/cut-project.md). The app reads it to
// show a cut's theme, scenes and exports natively.

export const CUT_PROJECT_SCHEMA = "boring-video/cut-project@1";
export const CUT_PROJECT_FILE = "cut-project.json";
export const STAGES = ["intake", "sources", "plan", "build", "review", "export", "delivered"] as const;
export const SCENE_STATUSES = ["planned", "built", "revising", "approved"] as const;

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, "must be a short identifier");
const seconds = z.number().finite().nonnegative();
// A path inside the project folder: relative, no backslashes, no parent segments.
export const projectPath = z
  .string()
  .min(1)
  .refine(
    (value) => !value.startsWith("/") && !value.includes("\\") && !value.includes("\0") && !value.split("/").includes(".."),
    "must be a path inside the project",
  );

export const cutProjectSchema = z.object({
  schema: z.literal(CUT_PROJECT_SCHEMA),
  title: z.string().trim().min(1),
  stage: z.enum(STAGES),
  updatedAt: z.string().optional(),
  format: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: z.number().positive().max(120),
  }),
  theme: z.object({
    summary: z.string(),
    audience: z.string().optional(),
    angle: z.string().optional(),
    look: z.string().optional(),
    palette: z.array(z.object({ name: z.string().optional(), hex: z.string().regex(/^#[0-9a-fA-F]{6}$/, "must be #rrggbb") })).optional(),
    typography: z
      .array(
        z.object({
          role: z.string(),
          family: z.string().min(1),
          weight: z.number().optional(),
          sample: z.string().optional(),
        }),
      )
      .optional(),
    styleFrames: z.array(projectPath).optional(),
    continuity: z.string().optional(),
  }),
  sources: z
    .array(
      z.object({
        id,
        label: z.string().optional(),
        location: z.string().min(1),
        durationSeconds: seconds.optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        fps: z.number().optional(),
        captions: z.string().optional(),
      }),
    )
    .default([]),
  composition: z
    .object({ entry: projectPath, durationSeconds: seconds.optional() })
    .nullish(),
  scenes: z
    .array(
      z.object({
        id,
        title: z.string().trim().min(1),
        purpose: z.string().optional(),
        startSeconds: seconds.optional(),
        durationSeconds: z.number().finite().positive().optional(),
        narration: z.string().optional(),
        extracts: z
          .array(
            z.object({
              sourceId: z.string(),
              inSeconds: seconds,
              outSeconds: seconds,
              says: z.string().optional(),
              why: z.string().optional(),
            }),
          )
          .optional(),
        visuals: z.string().optional(),
        status: z.enum(SCENE_STATUSES),
        proofs: z.array(projectPath).optional(),
        /** The recorded narration for this scene, with its measured length. */
        voiceover: z.object({ path: projectPath, durationSeconds: z.number().finite().optional() }).optional(),
        notes: z.string().optional(),
      }),
    )
    .default([]),
  exports: z
    .array(
      z.object({
        path: projectPath,
        label: z.string().optional(),
        kind: z.enum(["review", "final"]).default("review"),
        createdAt: z.string().optional(),
        durationSeconds: seconds.optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        fps: z.number().optional(),
      }),
    )
    .default([]),
});

export type CutProject = z.infer<typeof cutProjectSchema>;
export type CutScene = CutProject["scenes"][number];
export type CutExport = CutProject["exports"][number];
export type CutStage = (typeof STAGES)[number];

/** A conformance finding: errors break the contract, warnings are worth fixing. */
export type CutIssue = { level: "error" | "warning"; message: string; sceneId?: string };

/** The latest review decision the user made on a scene in the app. */
export type CutReview = {
  sceneId: string;
  decision: "approve" | "revise";
  notes: string;
  createdAt: string;
  /** The scene changed after this decision, so it applies to an earlier version. */
  stale: boolean;
};

export type CutSource = {
  id: string;
  label: string;
  location: string;
  kind: "file" | "url";
};

export type CutSessionSummary = {
  id: string;
  title: string;
  createdAt: string;
  conversationId: string;
};

/** Everything the 剪辑仔 page shows for one project. */
export type CutSessionDetail = CutSessionSummary & {
  sources: CutSource[];
  /** The validated manifest, or undefined when it is missing or invalid. */
  project?: CutProject;
  issues: CutIssue[];
  reviews: CutReview[];
  /** Changes whenever a file the preview plays changes; reloads the player. */
  previewRevision: string;
};

export function initialProject(input: {
  title: string;
  summary: string;
  width: number;
  height: number;
  fps?: number;
}): CutProject {
  return {
    schema: CUT_PROJECT_SCHEMA,
    title: input.title,
    stage: "intake",
    updatedAt: new Date().toISOString(),
    format: { width: input.width, height: input.height, fps: input.fps ?? 30 },
    theme: { summary: input.summary },
    sources: [],
    scenes: [],
    exports: [],
  };
}

export const ASPECT_RATIOS = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
} as const;
export type AspectRatio = keyof typeof ASPECT_RATIOS;
