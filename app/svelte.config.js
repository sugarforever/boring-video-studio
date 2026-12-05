import adapter from "@sveltejs/adapter-node";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

// BORING_VIDEO_BUILD=<name> builds into build-<name>/ beside the default
// build/ (see scripts/build.mjs).
const name = process.env.BORING_VIDEO_BUILD;
// Production review files are read and written by one module of the skill
// package, which its review helper uses too.
const reviewCore = "../skills/boring-video/boring-video/scripts/review-core.mjs";

export default {
  preprocess: vitePreprocess({ script: true }),
  kit: {
    adapter: adapter(name ? { out: `build-${name}` } : undefined),
    alias: { $review: reviewCore },
    ...(name ? { outDir: `.svelte-kit-${name}` } : {}),
  },
};
