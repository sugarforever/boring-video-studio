import { cp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { dirname, join, relative, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(app, "../skills/boring-video");
const destination = join(app, "resources/skills");
const skip = (path) =>
  ["__pycache__", ".DS_Store", ".venv", "node_modules", "tests"].includes(basename(path)) || path.endsWith(".pyc");

const skills = [];
for (const entry of await readdir(source, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  try { await readFile(join(source, entry.name, "SKILL.md")); }
  catch (error) { if (error.code === "ENOENT") continue; throw error; }
  skills.push(entry.name);
}
if (!skills.length) throw Error("No Boring Video skills found");

/** Every file under `root` that bundling keeps, by relative path, with its bytes. */
async function files(root, names) {
  const found = new Map();
  async function walk(dir) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (skip(path)) continue;
      if (entry.isDirectory()) await walk(path);
      else found.set(relative(root, path), await readFile(path));
    }
  }
  for (const name of names) await walk(join(root, name));
  return found;
}

// Leave an up-to-date bundle alone, so a build never rewrites it under a
// running test suite or app.
const wanted = await files(source, skills);
const bundled = await files(destination, (await readdir(destination).catch(() => [])));
const current = wanted.size === bundled.size && [...wanted].every(([path, bytes]) => bundled.get(path)?.equals(bytes));
if (current) {
  console.log(`Boring Video skills are up to date (${skills.length}).`);
} else {
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });
  for (const name of skills)
    await cp(join(source, name), join(destination, name), { recursive: true, filter: (path) => !skip(path) });
  console.log(`Bundled ${skills.length} Boring Video skills with references, scripts and assets.`);
}
