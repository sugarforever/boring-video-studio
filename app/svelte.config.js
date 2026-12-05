import adapter from "@sveltejs/adapter-node";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

// BORING_VIDEO_BUILD=<name> builds into build-<name>/ beside the default
// build/ (see scripts/build.mjs).
const name = process.env.BORING_VIDEO_BUILD;
export default {
  preprocess: vitePreprocess({ script: true }),
  kit: {
    adapter: adapter(name ? { out: `build-${name}` } : undefined),
    ...(name ? { outDir: `.svelte-kit-${name}` } : {}),
  },
};
