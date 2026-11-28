import { cp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(app, "../skills/boring-video");
const destination = join(app, "resources/skills");
await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
let count = 0;
for (const entry of await readdir(source, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  try { await readFile(join(source, entry.name, "SKILL.md")); }
  catch (error) { if (error.code === "ENOENT") continue; throw error; }
  await cp(join(source, entry.name), join(destination, entry.name), {
    recursive: true,
    filter: path => !["__pycache__", ".DS_Store", ".venv", "node_modules", "tests"].includes(basename(path)) && !path.endsWith(".pyc"),
  });
  count++;
}
if (!count) throw Error("No Boring Video skills found");
console.log(`Bundled ${count} Boring Video skills with references, scripts and assets.`);
