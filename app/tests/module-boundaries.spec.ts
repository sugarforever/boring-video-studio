import { expect, test } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

// A feature imports only shared code, never another feature, so each can be
// changed or removed on its own (.scratch/modular-refactor/spec.md).

const src = resolve(import.meta.dirname, "..", "src");

const FEATURES: Record<string, string[]> = {
  cut: ["lib/cut/", "lib/server/cut/", "lib/components/cut/", "routes/cut/", "routes/cut-runtime/", "routes/api/cut/"],
  production: [
    "lib/productions.ts",
    "lib/server/productions/",
    "lib/components/production/",
    "routes/productions/",
    "routes/api/productions/",
  ],
  narration: ["lib/server/narration/", "routes/record/", "routes/api/narration/"],
};

const featureOf = (path: string) =>
  Object.keys(FEATURES).find((feature) => FEATURES[feature].some((prefix) => path === prefix || path.startsWith(prefix)));

async function files(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)])),
  );
  return nested.flat().filter((file) => /\.(ts|js|svelte)$/.test(file));
}

/** Each import specifier in a file, resolved to a path under src when it points there. */
function imports(file: string, source: string) {
  const specifiers = [...source.matchAll(/(?:import|export)[^'"`;]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)].map(
    (match) => match[1] ?? match[2],
  );
  return specifiers.flatMap((specifier) => {
    if (specifier.startsWith("$lib/")) return [`lib/${specifier.slice(5)}`];
    if (specifier.startsWith(".")) return [relative(src, resolve(dirname(file), specifier))];
    return [];
  });
}

/** An import target as written may omit its extension: match it against feature prefixes either way. */
const targetFeature = (target: string) => featureOf(target) ?? featureOf(`${target}.ts`) ?? featureOf(`${target}/`);

/** Every import from a file of `from` (a feature, or shared code) to a file of a different feature. */
async function crossings(from: (feature: string | undefined) => boolean) {
  const found: string[] = [];
  for (const file of await files(src)) {
    const path = relative(src, file);
    const own = featureOf(path);
    if (!from(own)) continue;
    for (const target of imports(file, await readFile(file, "utf8"))) {
      const other = targetFeature(target);
      if (other && other !== own) found.push(`${path} → ${target}`);
    }
  }
  return found;
}

test("no feature imports another feature", async () => {
  expect(await crossings((feature) => feature !== undefined)).toEqual([]);
});

test("shared code imports no feature, so any feature can be removed", async () => {
  expect(await crossings((feature) => feature === undefined)).toEqual([]);
});
