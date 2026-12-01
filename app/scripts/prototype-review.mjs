// THROWAWAY launcher. Starts the existing SvelteKit route in a separate Electron window.
import { createServer } from "vite";
import { spawn } from "node:child_process";
import electron from "electron";
const server = await createServer({ server: { host: "127.0.0.1", port: 5174 } });
await server.listen();
const address = server.httpServer.address();
const url = `http://127.0.0.1:${address.port}/?prototype=review&variant=A`;
console.log(`\nArtifact review UX prototype: ${url}\nUse ← / → to switch layouts. Revisions are in-memory demonstrations.\n`);
const child = spawn(electron, ["desktop/prototype-review.cjs", url], { stdio: "inherit" });
const close = async () => { child.kill(); await server.close(); };
process.on("SIGINT", () => void close());
process.on("SIGTERM", () => void close());
child.on("exit", async code => { await server.close(); process.exitCode = code || 0; });
