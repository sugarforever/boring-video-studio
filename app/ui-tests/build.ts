import { execFileSync } from "node:child_process";

// Build the app into build-ui/ once, before any spec starts a backend.
export default function build() {
  execFileSync(process.execPath, ["scripts/build.mjs"], { stdio: "inherit" });
}
