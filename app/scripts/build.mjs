import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Builds the app into build/. With BORING_VIDEO_BUILD=<name> it builds into
// build-<name>/ (and .svelte-kit-<name>/), so the UI suite can build while the
// unit suite builds or runs against build/. svelte.config.js and server.mjs
// read the same variable.
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const name = process.env.BORING_VIDEO_BUILD;
const run = (...args) => execFileSync(process.execPath, args, { cwd: app, stdio: "inherit" });

run("scripts/bundle-skills.mjs");
run("node_modules/vite/bin/vite.js", "build");
await build({
  absWorkingDir: app,
  entryPoints: ["src/lib/server/startup.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  tsconfig: "tsconfig.json",
  outfile: `${name ? `build-${name}` : "build"}/startup.js`,
  logLevel: "warning",
});
