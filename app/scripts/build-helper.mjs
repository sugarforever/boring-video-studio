import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

// Compile the narration capture helper (ADR-0001) from Swift source into the
// resources staged beside the backend, for both the dev run (`desktop:dev`) and
// packaging (`desktop:prepare`). The backend resolves it at
// resources/narration/narration-helper relative to its own directory, which is
// the app root in dev and the staged backend when packaged.
const arch = process.argv[2] || process.arch; // arm64 | x64
if (process.platform !== "darwin")
  throw new Error("The narration capture helper builds on macOS only");
if (!["arm64", "x64"].includes(arch))
  throw new Error(`Unsupported helper architecture: ${arch}`);

const target = `${arch === "x64" ? "x86_64" : "arm64"}-apple-macos12.0`;
const source = resolve("desktop/narration/narration-helper.swift");
const outputDir = resolve("resources/narration");
mkdirSync(outputDir, { recursive: true });
const binary = join(outputDir, "narration-helper");

execFileSync("swiftc", ["-O", "-target", target, "-o", binary, source], {
  stdio: "inherit",
});
console.log(`Narration capture helper built for macOS ${arch} → ${binary}`);
