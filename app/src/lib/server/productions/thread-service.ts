import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ApiError } from "$lib/server/errors";
import { resolveInside } from "$lib/server/shared/files";
import type { ProductionSummary, TextAnchor, Thread } from "$lib/productions";
import { locate } from "$lib/anchors";
import { catalog } from "./catalog";
import { commentMessage, replyMessage } from "./messages";
import type { ProductionRuntime } from "./productions";
import type { Registry } from "./registry";
import { newThreadId, readThreads, writeThread } from "./threads";

// Comments the user sends on their own, and the Threads they start: listed
// with where each Anchor sits in its Artifact now, replied to, resolved and
// reopened. A Comment sent alone reaches the agent at once.

const invalid = (message: string) => new ApiError(400, "PRODUCTION_INVALID", message);

export function threadService(registry: Registry, runtime: ProductionRuntime) {
  /** Check a Comment (sent alone or kept as a Draft Comment) against the Artifact it points at. */
  async function checkComment(production: ProductionSummary, input: { artifactId: string; body: string; anchor?: TextAnchor }) {
    const body = typeof input.body === "string" ? input.body.trim() : "";
    if (!body) throw invalid("Write the Comment");
    if (body.length > 20000) throw invalid("Keep the Comment under 20,000 characters");
    const { artifacts } = await catalog(production);
    const artifact = artifacts.find((a) => a.id === input.artifactId);
    if (!artifact) throw new ApiError(404, "PRODUCTION_NOT_FOUND", "Artifact not found");
    let anchor: TextAnchor | undefined;
    if (input.anchor !== undefined) {
      const { quote, prefix = "", suffix = "" } = input.anchor ?? ({} as TextAnchor);
      if (typeof quote !== "string" || !quote.trim() || quote.length > 5000) throw invalid("Select the words to comment on");
      if (typeof prefix !== "string" || typeof suffix !== "string" || prefix.length > 500 || suffix.length > 500)
        throw invalid("Invalid Anchor");
      if (artifact.kind !== "text") throw invalid("Only text Artifacts take word Anchors");
      const text = await readFile(join(production.folder, artifact.path), "utf8");
      if (!locate(text, { quote, prefix, suffix }))
        throw new ApiError(409, "PRODUCTION_STALE", "Those words are no longer in the Artifact; reload it and select again");
      anchor = { quote, prefix, suffix };
    }
    return { artifact, body, anchor };
  }

  return {
    checkComment,

    /** The Production's Threads, oldest first, optionally for one Artifact. */
    async threads(id: string, artifactId?: string): Promise<Thread[]> {
      const { folder } = await registry.production(id);
      const all = await readThreads(folder);
      const threads = artifactId ? all.filter((thread) => thread.artifactId === artifactId) : all;
      // Place each anchored Thread in its Artifact as it is now, or mark it Outdated.
      const texts = new Map<string, Promise<string | undefined>>();
      const textOf = (path: string) => {
        if (!texts.has(path))
          texts.set(path, resolveInside(folder, path).then((file) => readFile(file, "utf8")).catch(() => undefined));
        return texts.get(path)!;
      };
      return Promise.all(
        threads.map(async (thread) => {
          if (!thread.anchor) return { ...thread, outdated: false };
          const text = await textOf(thread.path);
          const at = text === undefined ? undefined : locate(text, thread.anchor);
          return at ? { ...thread, outdated: false, at } : { ...thread, outdated: true };
        }),
      );
    },

    /** Start a Thread with the user's Comment and send it to the agent on its own. */
    async comment(id: string, input: { artifactId: string; body: string; anchor?: TextAnchor }): Promise<Thread> {
      const production = await registry.production(id);
      const { artifact, body, anchor } = await checkComment(production, input);
      const now = new Date().toISOString();
      const thread: Thread = {
        id: newThreadId(),
        artifactId: artifact.id,
        path: artifact.path,
        status: "open",
        ...(anchor ? { anchor } : {}),
        version: artifact.digest,
        createdAt: now,
        comments: [{ author: "user", at: now, body }],
      };
      await writeThread(production.folder, thread);
      if (production.conversationId)
        await runtime.submit(production.conversationId, `thread-${thread.id}`, commentMessage(artifact, thread, body));
      return thread;
    },

    /** The user's reply (sent to the agent), or their resolving or reopening a Thread. */
    async act(id: string, threadId: string, action: { op: "reply"; body: string } | { op: "resolve" | "reopen" }): Promise<Thread> {
      const production = await registry.production(id);
      const thread = (await readThreads(production.folder)).find((t) => t.id === threadId);
      if (!thread) throw new ApiError(404, "PRODUCTION_NOT_FOUND", "Thread not found");
      if (action.op === "reply") {
        const body = typeof action.body === "string" ? action.body.trim() : "";
        if (!body) throw invalid("Write the reply");
        if (body.length > 20000) throw invalid("Keep the reply under 20,000 characters");
        const at = new Date().toISOString();
        thread.comments.push({ author: "user", at, body });
        await writeThread(production.folder, thread);
        if (production.conversationId)
          await runtime.submit(production.conversationId, `thread-${thread.id}-${at}`, replyMessage(thread, body));
      } else if (action.op === "resolve" || action.op === "reopen") {
        thread.status = action.op === "resolve" ? "resolved" : "open";
        await writeThread(production.folder, thread);
      } else throw invalid("Unknown action");
      return thread;
    },

  };
}

export type ThreadService = ReturnType<typeof threadService>;
