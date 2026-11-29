import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { createInterface, type Interface } from "node:readline";
import {
  CaptureError,
  type AssembledArtifact,
  type Capabilities,
  type CaptureTransport,
} from "./capture";

// The compiled Swift helper (ADR-0001). Resolved from NARRATION_HELPER_PATH when
// set (dev staging and the test build point it at a freshly compiled binary),
// otherwise from the resources staged beside the backend for both the dev and
// packaged builds.
export function helperPath(): string {
  return (
    process.env.NARRATION_HELPER_PATH ||
    resolve("resources/narration/narration-helper")
  );
}

const PROTOCOL_VERSION = 1;

function toCapabilities(result: Record<string, unknown>): Capabilities {
  const format = (result.format ?? {}) as Partial<Capabilities["format"]>;
  return {
    available: result.available !== false,
    microphone: (result.microphone as Capabilities["microphone"]) ?? "unknown",
    canCapture: result.canCapture === true,
    format: {
      sampleRate: Number(format.sampleRate ?? 48000),
      channels: Number(format.channels ?? 1),
      bitDepth: Number(format.bitDepth ?? 16),
    },
    helperVersion:
      typeof result.helperVersion === "string" ? result.helperVersion : undefined,
  };
}

interface Pending {
  resolve: (value: Record<string, unknown>) => void;
  reject: (reason: Error) => void;
}

/**
 * A CaptureTransport backed by the real Swift helper over JSON Lines. The helper
 * is spawned lazily on the first call and reused; a versioned handshake gates
 * all requests, each request is correlated by `requestId`, and a helper exit
 * rejects everything in flight with an `unavailable` CaptureError so the UI can
 * show a clear blocked state instead of hanging.
 */
export function swiftCaptureTransport(
  options: { helperPath?: string; env?: Record<string, string> } = {},
): CaptureTransport {
  const binary = options.helperPath || helperPath();
  let child: ChildProcessWithoutNullStreams | undefined;
  let reader: Interface | undefined;
  let ready: Promise<void> | undefined;
  let closed = false;
  const pending = new Map<string, Pending>();

  function fail(error: Error) {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  }

  function ensure(): Promise<void> {
    if (ready) return ready;
    ready = new Promise<void>((resolveReady, rejectReady) => {
      let settled = false;
      let spawned: ChildProcessWithoutNullStreams;
      try {
        spawned = spawn(binary, [], {
          stdio: ["pipe", "pipe", "pipe"],
          env: { ...process.env, ...options.env },
        });
      } catch (cause) {
        rejectReady(
          new CaptureError(
            "unavailable",
            `Audio capture helper could not start: ${(cause as Error).message}`,
          ),
        );
        return;
      }
      child = spawned;
      spawned.on("error", (cause) => {
        const error = new CaptureError(
          "unavailable",
          `Audio capture helper could not start: ${cause.message}`,
        );
        if (!settled) {
          settled = true;
          rejectReady(error);
        }
        fail(error);
      });
      spawned.on("exit", () => {
        const error = new CaptureError("unavailable", "Audio capture helper exited");
        if (!settled) {
          settled = true;
          rejectReady(error);
        }
        fail(error);
        child = undefined;
        ready = undefined;
      });
      spawned.stderr.setEncoding("utf8");
      spawned.stderr.on("data", () => {
        /* Diagnostics only; the protocol never rides on stderr. */
      });
      reader = createInterface({ input: spawned.stdout });
      reader.on("line", (line) => {
        if (!line.trim()) return;
        let message: Record<string, unknown>;
        try {
          message = JSON.parse(line);
        } catch {
          return; // A non-JSON line is diagnostic noise, not a protocol message.
        }
        if (message.event === "ready") {
          if (message.protocolVersion !== PROTOCOL_VERSION) {
            const error = new CaptureError(
              "unavailable",
              `Unsupported helper protocol ${String(message.protocolVersion)}`,
            );
            settled = true;
            rejectReady(error);
            fail(error);
            spawned.kill("SIGKILL");
            return;
          }
          settled = true;
          resolveReady();
          return;
        }
        const id = message.id;
        if (typeof id === "string" && pending.has(id)) {
          const waiter = pending.get(id)!;
          pending.delete(id);
          if (message.ok === false) {
            const error = (message.error ?? {}) as {
              code?: string;
              message?: string;
            };
            waiter.reject(
              new CaptureError(
                error.code === "unknown-method" ? "failed" : "blocked",
                error.message || "Capture request failed",
              ),
            );
          } else {
            waiter.resolve((message.result ?? {}) as Record<string, unknown>);
          }
        }
      });
    });
    return ready;
  }

  async function request(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (closed) throw new CaptureError("unavailable", "Capture transport is closed");
    await ensure();
    const current = child;
    if (!current) throw new CaptureError("unavailable", "Audio capture helper exited");
    const id = randomUUID();
    const line = JSON.stringify(params ? { id, method, params } : { id, method });
    return new Promise<Record<string, unknown>>((resolveRequest, rejectRequest) => {
      pending.set(id, { resolve: resolveRequest, reject: rejectRequest });
      current.stdin.write(line + "\n");
    });
  }

  return {
    async capabilities(): Promise<Capabilities> {
      return toCapabilities(await request("capabilities.get"));
    },
    async requestPermission(): Promise<Capabilities> {
      // Waits for the user to answer the OS prompt; request() has no timeout so
      // the narrator is never rushed. Never invoked by a capability probe.
      return toCapabilities(await request("permission.request"));
    },
    async start(params) {
      await request("capture.start", { ...params });
    },
    async stop(params) {
      const result = await request("capture.stop", { ...params });
      if (typeof result.path !== "string")
        throw new CaptureError("failed", "Helper did not register a Take file");
      return {
        path: result.path,
        durationMs:
          typeof result.durationMs === "number" ? result.durationMs : undefined,
      };
    },
    async status() {
      const result = await request("capture.status");
      return {
        state: result.state === "recording" ? "recording" : "idle",
        takeId: typeof result.takeId === "string" ? result.takeId : undefined,
      };
    },
    async assemble(params): Promise<AssembledArtifact> {
      // The helper runs assembly as a media job over the same JSON Lines bridge.
      // A short WAV concat completes synchronously, so job.submit resolves with
      // the registered artifact; the job is idempotent by jobId on the helper.
      const result = await request("job.submit", { ...params });
      if (typeof result.path !== "string")
        throw new CaptureError("failed", "Helper did not register an Assembled Audio");
      return {
        jobId: typeof result.jobId === "string" ? result.jobId : params.jobId,
        path: result.path,
        durationMs:
          typeof result.durationMs === "number" ? result.durationMs : undefined,
      };
    },
    async close() {
      closed = true;
      const current = child;
      if (!current) return;
      try {
        current.stdin.write(JSON.stringify({ id: randomUUID(), method: "shutdown" }) + "\n");
      } catch {
        /* The helper may already be gone. */
      }
      await new Promise<void>((resolveClose) => {
        const timer = setTimeout(() => {
          current.kill("SIGKILL");
          resolveClose();
        }, 2000);
        current.once("exit", () => {
          clearTimeout(timer);
          resolveClose();
        });
      });
      reader?.close();
      child = undefined;
      ready = undefined;
    },
  };
}
