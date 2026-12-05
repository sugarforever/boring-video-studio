import { afterEach, expect, test } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApplicationSkills } from "../src/lib/server/skills/bundled";
import { createSkillStore } from "../src/lib/server/skills/store";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "boring-bundled-"));
  directories.push(root);
  const bundled = join(root, "resources", "skills");
  await mkdir(join(bundled, "boring-video", "references"), { recursive: true });
  await writeFile(join(bundled, "boring-video", "SKILL.md"),
    "---\nname: boring-video\ndescription: Make videos\n---\nRead references/note.md.");
  await writeFile(join(bundled, "boring-video", "references", "note.md"), "Bundled supporting content");
  const store = createSkillStore(join(root, "user-skills"));
  return { bundled, store };
}

test("fresh installs advertise bundled skills with readable supporting files", async () => {
  const { bundled, store } = await fixture();
  const skills = createApplicationSkills(store, bundled);
  expect(skills.list()).toMatchObject([{ name: "boring-video", bundled: true }]);
  const context = skills.context();
  const entry = JSON.parse(context.split("\n").find(line => line.startsWith("{"))!);
  expect(await readFile(entry.path, "utf8")).toContain("Read references/note.md");
  expect(await readFile(join(entry.path, "../references/note.md"), "utf8"))
    .toBe("Bundled supporting content");
  expect(store.list()).toEqual([]);
});

test("bundled IDs survive restarts and exclusions leave user skills intact", async () => {
  const { bundled, store } = await fixture();
  const found = await store.discover([{ path: "SKILL.md", content: Buffer.from(
    "---\nname: user-skill\ndescription: User content\n---\nHello") }], "Local folder");
  await store.install(found.importId, [""]);
  const first = createApplicationSkills(store, bundled);
  const id = first.list().find(skill => skill.bundled)!.id;
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  const restarted = createApplicationSkills(store, bundled);
  expect(restarted.list().find(skill => skill.bundled)!.id).toBe(id);
  expect(restarted.list()).toHaveLength(2);
  expect(restarted.context([id])).not.toContain('"name":"boring-video"');
  expect(restarted.context([id])).toContain('"name":"user-skill"');
});

test("bundled skills take precedence over an installed skill with the same name", async () => {
  const { bundled, store } = await fixture();
  const found = await store.discover([{ path: "SKILL.md", content: Buffer.from(
    "---\nname: boring-video\ndescription: Duplicate\n---\nOther") }], "Local folder");
  await store.install(found.importId, [""]);
  expect(createApplicationSkills(store, bundled).list()).toMatchObject([
    { name: "boring-video", description: "Make videos", bundled: true },
  ]);
  expect(store.list()).toHaveLength(1);
});

test("missing bundled resources fail explicitly instead of silently shipping an empty agent", async () => {
  const { bundled, store } = await fixture();
  expect(() => createApplicationSkills(store, join(bundled, "missing"))).toThrow(/bundled skills/i);
});

test("in the app, the speech skills use the app tools and keep the Credential out of the agent", async () => {
  // .scratch/speech-models/issues/10-skills-use-app-tools.md: the skill package as shipped.
  const skills = join(import.meta.dirname, "..", "..", "skills", "boring-video");
  const read = (path: string) => readFile(join(skills, path), "utf8");
  const tts = await read("minimax-tts/SKILL.md");
  const standalone = tts.indexOf("## Standalone");
  expect(standalone).toBeGreaterThan(0);
  const inApp = tts.slice(0, standalone);
  expect(inApp).toContain("`list_voices`");
  expect(inApp).toContain("`synthesize_speech`");
  // The key and the script belong to the standalone branch only.
  for (const outside of ["MINIMAX_API_KEY", "MINIMAX_API_BASE", "minimax_tts.py"]) {
    expect(inApp).not.toContain(outside);
    expect(tts.slice(standalone)).toContain(outside);
  }
  expect(await read("record-narration/SKILL.md")).toContain("`transcribe_audio`");
  expect(await read("video-cut/SKILL.md")).toContain("`synthesize_speech`");
  expect(await read("boring-video/SKILL.md")).toContain("Production's Voice");
  expect(await read("boring-video/references/hyperframes-review-project.md")).toContain("`synthesize_speech`");
});
