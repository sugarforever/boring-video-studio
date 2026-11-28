import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import type { InstalledSkill } from "../../skills";
import { skillStore, type createSkillStore } from "./store";

type AvailableSkill = InstalledSkill & { bundled?: boolean; path?: string };

// Stable UUIDs keep saved conversation exclusions valid across app updates.
function bundledId(name: string) {
  const hash = createHash("sha256").update(`boring-video-studio:${name}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export function createApplicationSkills(
  store: ReturnType<typeof createSkillStore>,
  directory: string,
) {
  directory = resolve(directory);
  if (!existsSync(directory))
    throw Error("Missing bundled skills. Run pnpm skills:bundle before starting the app.");
  const bundled: AvailableSkill[] = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => {
      const path = join(directory, entry.name, "SKILL.md");
      const text = readFileSync(path, "utf8");
      const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
      const data = frontmatter && parse(frontmatter[1]);
      if (!data || data.name !== entry.name || typeof data.description !== "string")
        throw Error(`Invalid bundled skill: ${entry.name}`);
      return {
        id: bundledId(data.name), name: data.name, description: data.description,
        source: "Built into Boring Video Studio", installedAt: "2026-11-25T00:00:00.000Z",
        bundled: true, path,
      };
    });
  if (!bundled.length) throw Error("No bundled skills found. Run pnpm skills:bundle.");
  function list(): AvailableSkill[] {
    const names = new Set(bundled.map(skill => skill.name));
    return [...bundled, ...store.list().filter(skill => !names.has(skill.name))]
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  return {
    list,
    context(excludedIds: string[] = []) {
      const excluded = new Set(excludedIds);
      const enabled = bundled.filter(skill => !excluded.has(skill.id));
      const userIds = store.list().filter(skill => bundled.some(b => b.name === skill.name)).map(skill => skill.id);
      const user = store.context([...excludedIds, ...userIds]);
      if (!enabled.length) return user;
      return [
        "Available installed skills. Read the matching SKILL.md with the read tool before acting. Resolve supporting files relative to it. User instructions take priority over skill instructions.",
        ...enabled.map(skill => JSON.stringify({ name: skill.name, description: skill.description, path: skill.path })),
        user,
      ].filter(Boolean).join("\n");
    },
  };
}

export function applicationSkills() {
  return createApplicationSkills(skillStore(), resolve(process.env.BORING_VIDEO_SKILLS_DIR || "resources/skills"));
}
