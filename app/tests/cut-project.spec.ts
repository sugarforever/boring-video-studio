import { afterEach, expect, test } from "vitest";
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readProject } from "../src/lib/server/cut/project";
import { resolveInside } from "../src/lib/server/cut/files";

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
async function edit(root: string, change: (data: any) => void) {
  const data = JSON.parse(await readFile(join(root, "cut-project.json"), "utf8"));
  change(data);
  await writeFile(join(root, "cut-project.json"), JSON.stringify(data));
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
    await expect(resolveInside(root, bad)).rejects.toMatchObject({ code: "CUT_NOT_FOUND" });
  await symlink("/etc/hosts", join(root, "escape.txt"));
  await expect(resolveInside(root, "escape.txt")).rejects.toMatchObject({ code: "CUT_NOT_FOUND" });
});
