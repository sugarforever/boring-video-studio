import { afterEach, expect, test } from "vitest";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readProject } from "../src/lib/server/cut/project";
import { resolveInside } from "../src/lib/server/shared/files";
import { clock, renderViews, span, VIEW_FILES, wavSeconds } from "../src/lib/server/cut/views";

const fixture = join(import.meta.dirname, "fixtures", "cut-project");
const cleanup: string[] = [];
afterEach(async () => {
  for (const dir of cleanup.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function project() {
  const dir = await mkdtemp(join(tmpdir(), "cut-project-"));
  cleanup.push(dir);
  const root = join(dir, "cut");
  await cp(fixture, root, { recursive: true });
  return root;
}
/** Change the record as the agent would: edit cut-project.json, then render its views. */
async function edit(root: string, change: (data: any) => void, { render = true } = {}) {
  const data = JSON.parse(await readFile(join(root, "cut-project.json"), "utf8"));
  change(data);
  await writeFile(join(root, "cut-project.json"), JSON.stringify(data));
  if (render) for (const [name, text] of Object.entries(renderViews(data))) await writeFile(join(root, name), text);
}

/** A silent 16-bit mono WAV of the given length. */
function wav(seconds: number, rate = 8000) {
  const size = Math.round(seconds * rate) * 2;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(36 + size, 4);
  header.write("WAVEfmt ", 8, "latin1");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "latin1");
  header.writeUInt32LE(size, 40);
  return Buffer.concat([header, Buffer.alloc(size)]);
}

test("the fixture project conforms to the contract", async () => {
  const reading = await readProject(await project());
  expect(reading.issues).toEqual([]);
  expect(reading.project?.scenes.map((s) => s.id)).toEqual(["s01", "s02"]);
  expect(Object.keys(reading.sceneDigests)).toEqual(["s01", "s02"]);
});

test("a missing or malformed record is reported, not thrown", async () => {
  const root = await project();
  await rm(join(root, "cut-project.json"));
  expect((await readProject(root)).issues).toEqual([{ level: "error", message: "cut-project.json is missing" }]);
  await writeFile(join(root, "cut-project.json"), "{");
  expect((await readProject(root)).issues[0].message).toBe("cut-project.json is not valid JSON");
  await writeFile(join(root, "cut-project.json"), JSON.stringify({ schema: "other" }));
  const reading = await readProject(root);
  expect(reading.project).toBeUndefined();
  expect(reading.issues.some((i) => i.message.startsWith("schema"))).toBe(true);
});

test("timing that disagrees with the entry, unknown sources and missing files are errors", async () => {
  const root = await project();
  await edit(root, (data) => {
    data.scenes[1].startSeconds = 5;
    data.scenes[1].extracts[0].sourceId = "nope";
    data.scenes.push({ id: "s03", title: "Later", status: "built" });
    data.exports.push({ path: "renders/cut-v1.mp4", kind: "review" });
  });
  const messages = (await readProject(root)).issues.filter((i) => i.level === "error").map((i) => i.message);
  expect(messages).toEqual(
    expect.arrayContaining([
      expect.stringContaining("scene s02 startSeconds 5 disagrees with its host (4)"),
      "scene s02 extract names unknown source nope",
      "scene s03 is built but index.html has no host with that id",
      "export renders/cut-v1.mp4 does not exist",
    ]),
  );
});

test("record paths cannot leave the project", async () => {
  const root = await project();
  await edit(root, (data) => {
    data.exports.push({ path: "../outside.mp4" });
  });
  const reading = await readProject(root);
  expect(reading.project).toBeUndefined();
  expect(reading.issues.some((i) => i.message.includes("must be a path inside the project"))).toBe(true);
});

test("a scene's digest changes with its scene file, not with other scenes or review status", async () => {
  const root = await project();
  const before = await readProject(root);
  await edit(root, (data) => {
    data.scenes[0].status = "approved";
    data.scenes[0].notes = "looks good";
  });
  const statusOnly = await readProject(root);
  expect(statusOnly.sceneDigests).toEqual(before.sceneDigests);
  const scene = join(root, "compositions", "s02.html");
  await writeFile(scene, (await readFile(scene, "utf8")).replace("0.8", "1.2"));
  const after = await readProject(root);
  expect(after.sceneDigests.s01).toBe(before.sceneDigests.s01);
  expect(after.sceneDigests.s02).not.toBe(before.sceneDigests.s02);
  expect(after.previewRevision).not.toBe(before.previewRevision);
});

test("file resolution refuses traversal and symlinks that escape the project", async () => {
  const root = await project();
  expect(await resolveInside(root, "compositions/s01.html")).toMatch(/compositions\/s01\.html$/);
  for (const bad of ["../x", "/etc/passwd", "a//b", "compositions/", "", "a\\b"])
    await expect(resolveInside(root, bad)).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
  await symlink("/etc/hosts", join(root, "escape.txt"));
  await expect(resolveInside(root, "escape.txt")).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
});

test("the app renders the views byte for byte as the skill's cut_project.py render does", async () => {
  // The fixture's NARRATION.md and CUTLIST.md were written by the Python renderer.
  const data = JSON.parse(await readFile(join(fixture, "cut-project.json"), "utf8"));
  const views = renderViews(data);
  for (const name of VIEW_FILES) expect(views[name]).toBe(await readFile(join(fixture, name), "utf8"));
  expect([0, 4, 812.2, 59.96, 3725.55].map(clock)).toEqual(["0:00.0", "0:04.0", "13:32.2", "1:00.0", "1:02:05.6"]);
  expect(span(5.55)).toBe("5.6 s");
  expect(renderViews({ title: "Empty", scenes: [] })["CUTLIST.md"]).toMatch(/# Cut list: Empty\n\n_No scenes planned yet\._\n$/);
});

test("a view edited by hand or not re-rendered is an error", async () => {
  const root = await project();
  const narration = join(root, "NARRATION.md");
  await writeFile(narration, (await readFile(narration, "utf8")).replace("slowest", "fastest"));
  expect((await readProject(root)).issues).toEqual([
    { level: "error", message: "NARRATION.md differs from cut-project.json; edit cut-project.json and run cut_project.py render" },
  ]);
  await edit(root, (data) => (data.scenes[0].visuals = "A new opening"), { render: false });
  await rm(narration);
  const messages = (await readProject(root)).issues.map((issue) => issue.message);
  expect(messages).toEqual([
    "NARRATION.md is missing; run cut_project.py render",
    "CUTLIST.md differs from cut-project.json; edit cut-project.json and run cut_project.py render",
  ]);
});

test("a voiceover is measured against its file and its scene", async () => {
  const root = await project();
  await mkdir(join(root, "audio"));
  await writeFile(join(root, "audio", "s01.wav"), wav(3.5));
  expect(wavSeconds(wav(3.5))).toBe(3.5);
  expect(wavSeconds(Buffer.from("not a wav"))).toBeUndefined();
  await edit(root, (data) => (data.scenes[0].voiceover = { path: "audio/s01.wav", durationSeconds: 3.5 }));
  const conforming = await readProject(root);
  expect(conforming.issues).toEqual([]);
  expect(await readFile(join(root, "CUTLIST.md"), "utf8")).toContain("- Voiceover: audio/s01.wav (3.5 s)");

  await edit(root, (data) => {
    data.scenes[0].voiceover.durationSeconds = 3;
    data.scenes[1].voiceover = { path: "audio/missing.wav", durationSeconds: 2 };
  });
  const errors = (await readProject(root)).issues.filter((issue) => issue.level === "error").map((issue) => issue.message);
  expect(errors).toEqual(["scene s01 voiceover declares 3s but audio/s01.wav is 3.50s", "scene s02 voiceover audio/missing.wav does not exist"]);

  // A re-recorded take changes what the user approved.
  await writeFile(join(root, "audio", "s01.wav"), wav(5));
  await edit(root, (data) => {
    data.scenes[0].voiceover = { path: "audio/s01.wav", durationSeconds: 5 };
    delete data.scenes[1].voiceover;
  });
  const longer = await readProject(root);
  expect(longer.issues).toEqual([{ level: "warning", message: "scene s01 voiceover (5s) runs past the scene (4s)", sceneId: "s01" }]);
  expect(longer.sceneDigests.s01).not.toBe(conforming.sceneDigests.s01);
});

test("the theme names colours and typefaces the composition uses", async () => {
  const root = await project();
  await edit(root, (data) => {
    data.theme.palette.push({ name: "alert", hex: "#FF0000" });
    data.theme.typography.push({ role: "mono", family: "JetBrains Mono" });
  });
  expect((await readProject(root)).issues.map((issue) => issue.message)).toEqual([
    "palette alert #ff0000 is not used in the composition",
    "typeface JetBrains Mono is not used in the composition",
  ]);
});
