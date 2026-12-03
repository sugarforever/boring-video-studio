// NARRATION.md and CUTLIST.md are views of cut-project.json, never a second
// copy of it. The format is part of the cut-project contract and matches the
// skill's `cut_project.py render` byte for byte (tests compare both against the
// fixture's rendered views), so the app can tell when a view was edited by hand
// or not re-rendered.

export const VIEW_FILES = ["NARRATION.md", "CUTLIST.md"] as const;
export type ViewFile = (typeof VIEW_FILES)[number];

const HEADER =
  "<!-- Generated from cut-project.json by `cut_project.py render`. Edit cut-project.json, not this file. -->";

type Raw = Record<string, unknown>;
const record = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter(record) : []);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
/** Python truthiness for the string fields a view prints. */
const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

const tenths = (seconds: number) => Math.floor(seconds * 10 + 0.5);

/** Cut or source time to a tenth: 0:04.0, 13:32.2, 1:02:05.6. */
export function clock(seconds: number) {
  const t = tenths(seconds);
  const h = Math.floor(t / 36000);
  const m = Math.floor((t % 36000) / 600);
  const rest = t % 600;
  const sec = `${String(Math.floor(rest / 10)).padStart(2, "0")}.${rest % 10}`;
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** A length to a tenth: "6.0 s". */
export function span(seconds: number) {
  const t = tenths(seconds);
  return `${Math.floor(t / 10)}.${t % 10} s`;
}

/** Render both views from the record as written (not as normalised by the schema). */
export function renderViews(data: Raw): Record<ViewFile, string> {
  const title = typeof data.title === "string" ? data.title : "";
  const scenes = list(data.scenes);
  const labels = new Map(list(data.sources).map((source) => [source.id, source.label]));
  const narration = [HEADER, "", `# Narration: ${title}`];
  const cutlist = [HEADER, "", `# Cut list: ${title}`];
  if (!scenes.length) {
    narration.push("", "_No scenes planned yet._");
    cutlist.push("", "_No scenes planned yet._");
  }
  for (const scene of scenes) {
    const heading = `## ${scene.id} · ${scene.title}`;
    narration.push("", heading, "", text(scene.narration) ?? "_No narration._");
    const lines: string[] = [];
    if (text(scene.purpose)) lines.push(`- Purpose: ${scene.purpose}`);
    const { startSeconds: start, durationSeconds: duration } = scene;
    if (isNumber(start) && isNumber(duration))
      lines.push(`- Cut time: ${clock(start)}–${clock(start + duration)} (${span(duration)})`);
    if (text(scene.visuals)) lines.push(`- Visuals: ${scene.visuals}`);
    const voiceover = scene.voiceover;
    if (record(voiceover) && text(voiceover.path)) {
      const measured = voiceover.durationSeconds;
      lines.push(`- Voiceover: ${voiceover.path}${isNumber(measured) ? ` (${span(measured)})` : ""}`);
    }
    const extracts = list(scene.extracts);
    if (extracts.length) {
      lines.push("- Original audio:");
      for (const extract of extracts) {
        const id = extract.sourceId;
        const label = text(labels.get(id)) ? `${labels.get(id)} [${id}]` : `[${id}]`;
        const from = isNumber(extract.inSeconds) ? extract.inSeconds : 0;
        const to = isNumber(extract.outSeconds) ? extract.outSeconds : 0;
        let line = `  - ${label} ${clock(from)}–${clock(to)}`;
        if (text(extract.says)) line += ` "${extract.says}"`;
        if (text(extract.why)) line += ` — ${extract.why}`;
        lines.push(line);
      }
    }
    cutlist.push("", heading, "", ...(lines.length ? lines : ["_Nothing planned yet._"]));
  }
  return { "NARRATION.md": narration.join("\n") + "\n", "CUTLIST.md": cutlist.join("\n") + "\n" };
}

/** Duration of a RIFF/WAVE file from its fmt byte rate and data size. */
export function wavSeconds(data: Buffer): number | undefined {
  if (data.length < 12 || data.toString("latin1", 0, 4) !== "RIFF" || data.toString("latin1", 8, 12) !== "WAVE") return;
  let offset = 12;
  let byteRate: number | undefined;
  let size: number | undefined;
  while (offset + 8 <= data.length) {
    const chunk = data.toString("latin1", offset, offset + 4);
    const length = data.readUInt32LE(offset + 4);
    if (chunk === "fmt " && length >= 12 && offset + 20 <= data.length) byteRate = data.readUInt32LE(offset + 16);
    else if (chunk === "data") {
      size = Math.min(length, data.length - offset - 8);
      break;
    }
    offset += 8 + length + (length & 1);
  }
  return byteRate && size !== undefined ? size / byteRate : undefined;
}
