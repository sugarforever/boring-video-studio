import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  CUT_PROJECT_FILE,
  cutProjectSchema,
  type CutIssue,
  type CutProject,
} from "$lib/cut/manifest";
import { collectCompositions, outlineEntry, type EntryOutline } from "./html";
import { resolveInside } from "$lib/server/shared/files";
import { renderViews, wavSeconds } from "./views";

// Reads a cut's project folder: validates cut-project.json against the
// contract, checks it against the HyperFrames entry, the files it names and the
// Markdown views rendered from it, and fingerprints what the preview plays. The rules match the skill's
// scripts/cut_project.py `check`, so the agent and the app agree.

export type ProjectReading = {
  project?: CutProject;
  issues: CutIssue[];
  /** Fingerprint of each scene's manifest entry and scene file. */
  sceneDigests: Record<string, string>;
  previewRevision: string;
  outline?: EntryOutline;
};

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

async function exists(root: string, relative: string) {
  try {
    await resolveInside(root, relative);
    return true;
  } catch {
    return false;
  }
}

export async function readProject(root: string): Promise<ProjectReading> {
  const issues: CutIssue[] = [];
  const error = (message: string, sceneId?: string) => issues.push({ level: "error", message, ...(sceneId ? { sceneId } : {}) });
  const warn = (message: string, sceneId?: string) => issues.push({ level: "warning", message, ...(sceneId ? { sceneId } : {}) });

  let text: string;
  try {
    text = await readFile(join(root, CUT_PROJECT_FILE), "utf8");
  } catch {
    return { issues: [{ level: "error", message: `${CUT_PROJECT_FILE} is missing` }], sceneDigests: {}, previewRevision: "none" };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { issues: [{ level: "error", message: `${CUT_PROJECT_FILE} is not valid JSON` }], sceneDigests: {}, previewRevision: digest(text) };
  }
  const parsed = cutProjectSchema.safeParse(raw);
  if (!parsed.success) {
    for (const problem of parsed.error.issues.slice(0, 20))
      error(`${problem.path.join(".") || CUT_PROJECT_FILE}: ${problem.message}`);
    return { issues, sceneDigests: {}, previewRevision: digest(text) };
  }
  const project = parsed.data;
  const frame = 1 / project.format.fps + 1e-6;

  // The entry and every scene file it mounts.
  let outline: EntryOutline | undefined;
  let compositionFiles: Record<string, string> = {};
  const revision = createHash("sha256").update(text);
  if (project.composition) {
    const { entry } = project.composition;
    let html: string | undefined;
    try {
      html = await readFile(await resolveInside(root, entry), "utf8");
    } catch {
      error(`composition entry ${entry} does not exist`);
    }
    if (html !== undefined) {
      revision.update(html);
      outline = outlineEntry(html);
      if (!outline) error(`${entry} has no element with data-composition-id`);
      const { files, missing } = await collectCompositions(root, entry, html);
      compositionFiles = files;
      for (const [src, content] of Object.entries(files)) revision.update(src).update(content);
      for (const src of missing) error(`${entry} mounts ${src}, which is missing or outside the project`);
      if (outline) {
        const declared = project.composition.durationSeconds;
        if (outline.duration !== undefined && declared !== undefined && Math.abs(declared - outline.duration) > frame)
          error(`composition.durationSeconds ${declared} disagrees with ${entry} data-duration ${outline.duration}; run cut_project.py sync`);
        if (outline.width && outline.height && (outline.width !== project.format.width || outline.height !== project.format.height))
          warn(`${entry} is ${outline.width}×${outline.height} but format is ${project.format.width}×${project.format.height}`);
        for (const host of outline.hosts)
          if (host.unresolved) warn(`scene ${host.id} data-start "${host.unresolved}" names no earlier element; it plays from 0`, host.id);
        // The theme names what the composition uses.
        const used = [html, ...Object.values(files)].join("\n").toLowerCase();
        for (const colour of project.theme.palette ?? []) {
          const hex = colour.hex.toLowerCase();
          if (!used.includes(hex)) warn(`palette ${colour.name || "colour"} ${hex} is not used in the composition`);
        }
        for (const face of project.theme.typography ?? [])
          if (!used.includes(face.family.toLowerCase())) warn(`typeface ${face.family} is not used in the composition`);
      }
    }
  }
  const hosts = new Map((outline?.hosts ?? []).map((host) => [host.id, host]));

  for (const still of project.theme.styleFrames ?? [])
    if (!(await exists(root, still))) warn(`style frame ${still} does not exist`);
  const sourceIds = new Set<string>();
  for (const source of project.sources) {
    if (sourceIds.has(source.id)) error(`source id ${source.id} is duplicated`);
    sourceIds.add(source.id);
  }

  const sceneIds = new Set<string>();
  const sceneDigests: Record<string, string> = {};
  let previousEnd: number | undefined;
  const total = outline?.duration;
  for (const scene of project.scenes) {
    if (sceneIds.has(scene.id)) error(`scene id ${scene.id} is duplicated`, scene.id);
    sceneIds.add(scene.id);
    const { startSeconds: start, durationSeconds: duration } = scene;
    if ((start === undefined) !== (duration === undefined))
      error(`scene ${scene.id} needs both startSeconds and durationSeconds, or neither`, scene.id);
    if (start !== undefined && duration !== undefined) {
      if (previousEnd !== undefined && start < previousEnd - frame) warn(`scene ${scene.id} starts before the previous scene ends`, scene.id);
      previousEnd = start + duration;
      if (total !== undefined && start + duration > total + frame) warn(`scene ${scene.id} ends after the composition ends`, scene.id);
    }
    const host = hosts.get(scene.id);
    if (scene.status !== "planned" && project.composition && outline && !host)
      error(`scene ${scene.id} is ${scene.status} but ${project.composition.entry} has no host with that id`, scene.id);
    if (host) {
      if (start !== undefined && Math.abs(start - host.start) > frame)
        error(`scene ${scene.id} startSeconds ${start} disagrees with its host (${host.start}); run cut_project.py sync`, scene.id);
      if (duration !== undefined && host.duration !== undefined && Math.abs(duration - host.duration) > frame)
        error(`scene ${scene.id} durationSeconds ${duration} disagrees with its host (${host.duration}); run cut_project.py sync`, scene.id);
    }
    for (const extract of scene.extracts ?? []) {
      if (!sourceIds.has(extract.sourceId)) error(`scene ${scene.id} extract names unknown source ${extract.sourceId}`, scene.id);
      if (!(extract.inSeconds < extract.outSeconds)) error(`scene ${scene.id} extract needs inSeconds < outSeconds`, scene.id);
    }
    for (const proof of scene.proofs ?? [])
      if (!(await exists(root, proof))) warn(`scene ${scene.id} proof ${proof} does not exist`, scene.id);
    const voiceover = scene.voiceover;
    let voiceoverInfo: Awaited<ReturnType<typeof stat>> | undefined;
    if (voiceover) {
      const declared = voiceover.durationSeconds;
      const file = await resolveInside(root, voiceover.path).catch(() => undefined);
      voiceoverInfo = file ? await stat(file).catch(() => undefined) : undefined;
      if (!file) error(`scene ${scene.id} voiceover ${voiceover.path} does not exist`, scene.id);
      else if (declared === undefined || declared <= 0) error(`scene ${scene.id} voiceover needs its measured durationSeconds`, scene.id);
      else {
        const measured = voiceover.path.toLowerCase().endsWith(".wav") ? wavSeconds(await readFile(file)) : undefined;
        if (measured !== undefined && Math.abs(measured - declared) > 0.05)
          error(`scene ${scene.id} voiceover declares ${declared}s but ${voiceover.path} is ${measured.toFixed(2)}s`, scene.id);
        if (duration !== undefined && declared > duration + frame)
          warn(`scene ${scene.id} voiceover (${declared}s) runs past the scene (${duration}s)`, scene.id);
      }
    }

    // What the user approves: the scene's editorial content and its scene file.
    const { status: _status, notes: _notes, ...content } = scene;
    const hash = createHash("sha256").update(JSON.stringify(content));
    if (host) hash.update(host.src).update(String(host.start)).update(String(host.duration)).update(compositionFiles[host.src] ?? "");
    for (const proof of scene.proofs ?? []) {
      const info = await stat(join(root, proof)).catch(() => undefined);
      hash.update(`${proof}:${info?.size ?? 0}:${info?.mtimeMs ?? 0}`);
    }
    if (voiceover) hash.update(`voiceover:${voiceoverInfo?.size ?? 0}:${voiceoverInfo?.mtimeMs ?? 0}`);
    sceneDigests[scene.id] = hash.digest("hex");
  }
  for (const host of outline?.hosts ?? [])
    if (!sceneIds.has(host.id)) warn(`${project.composition?.entry} hosts scene ${host.id}, which the manifest does not list; run cut_project.py sync`, host.id);

  // NARRATION.md and CUTLIST.md are views of this record, never a second copy.
  for (const [name, expected] of Object.entries(renderViews(raw as Record<string, unknown>))) {
    const actual = await readFile(join(root, name), "utf8").catch(() => undefined);
    if (actual === undefined) {
      if (project.scenes.length) error(`${name} is missing; run cut_project.py render`);
    } else if (actual !== expected) error(`${name} differs from ${CUT_PROJECT_FILE}; edit ${CUT_PROJECT_FILE} and run cut_project.py render`);
  }

  for (const item of project.exports) {
    const info = (await exists(root, item.path)) ? await stat(join(root, item.path)).catch(() => undefined) : undefined;
    if (!info) error(`export ${item.path} does not exist`);
    else revision.update(`${item.path}:${info.size}:${info.mtimeMs}`);
  }

  return { project, issues, sceneDigests, previewRevision: revision.digest("hex").slice(0, 16), outline };
}

