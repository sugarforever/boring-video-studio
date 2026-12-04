import { agentRuntime } from "$lib/server/shared/agent-runtime";
import { openDatabase } from "$lib/server/shared/sqlite";
import { processSingleton } from "$lib/server/shared/singleton";
import { openRegistry } from "./registry";
import { reviewService } from "./review-service";
import { threadService } from "./thread-service";

// A Production is one folder that holds all its facts and is the agent's
// working folder (docs/contexts/production/GLOSSARY.md). The app keeps only an
// index here: which folders are Productions and which conversation works in
// each. The conversation's own history stays in the app's data directory.
//
// This module composes the Productions service from its parts:
// - registry.ts: the index, Productions folders, starting and opening
// - thread-service.ts: Comments sent on their own, and Threads
// - review-service.ts: Draft Comments, Reviews, Approvals, Gates, the Inbox,
//   and changes since the Reviewed Version
// - messages.ts: everything written for the agent and into the Brief
// The files a Production keeps are read and written by artifacts.ts,
// review.ts (the review manifest) and threads.ts.

export { PRODUCTION_FILE, defaultProductionsFolder, type StartInput } from "./registry";

/** The conversation runtime a Production drives. Injected so tests can fake it. */
export type ProductionRuntime = {
  createConversation(workingFolder: string): Promise<{ id: string }>;
  submit(conversationId: string, requestId: string, content: string): Promise<unknown>;
};

export type Productions = ReturnType<typeof openProductions>;

/** The process-wide store, driving the real Pi runtime. */
export function productions(): Productions {
  return processSingleton("__productions", () => openProductions({ runtime: agentRuntime("PRODUCTION_NO_MODEL") }));
}

export function openProductions(options: { runtime: ProductionRuntime }) {
  const { runtime } = options;
  const db = openDatabase("productions.sqlite");
  const registry = openRegistry(db, runtime);
  const threads = threadService(registry, runtime);
  const reviews = reviewService(db, registry, threads, runtime);
  const { production: _production, folderOf: _folderOf, ...productions } = registry;
  const { checkComment: _checkComment, ...threadActions } = threads;
  return {
    ...productions,
    ...threadActions,
    ...reviews,
    close() {
      if (db.isOpen) db.close();
    },
  };
}
