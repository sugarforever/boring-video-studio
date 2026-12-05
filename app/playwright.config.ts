import { defineConfig } from "@playwright/test";

// The UI suite: one spec per mode, each test against its own backend and data
// directory (ui-tests/harness.ts). It runs the build in build-ui/, so it can run
// while the unit suite builds or runs against build/. Set here, the variable
// reaches the global setup, the workers and every backend they start.
process.env.BORING_VIDEO_BUILD = "ui";

export default defineConfig({
  testDir: "ui-tests",
  globalSetup: "./ui-tests/build.ts",
  outputDir: "test-results/ui",
  fullyParallel: true,
  timeout: 120_000,
  reporter: [["list"]],
});
