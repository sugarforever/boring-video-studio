# 01: Let an agent conversation work in any folder

**What to build:** Prefactor. Today an agent conversation's working directory is
derived from where its durable state is stored, so it always lands inside the
app's data directory. Let the creator of a conversation pass the working folder
explicitly, so a Production can later make its own folder the agent's working
folder while the conversation history stays in the app's data directory.
Existing Chat and 剪辑仔 conversations keep exactly their current working
directories, including after restart and recovery. No user-visible change.

**References:** `.scratch/production-review/spec.md` (Implementation Decisions:
Production store); `docs/contexts/production/GLOSSARY.md` (Production);
`docs/adr/0002-review-state-lives-in-production-files.md`.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test`; `pnpm check`.

- [x] A conversation can be created with an explicit working folder outside the app's data directory, and the agent's commands run there.
- [x] The chosen working folder survives restart and runtime recovery.
- [x] Conversations created without one keep their current working directory; existing Chat and 剪辑仔 tests pass unchanged.
- [x] `pnpm test` and `pnpm check` pass.

## Comments

Implemented on `claude/production-01-agent-working-folder` (from `783b0f1e`).
`ConversationConfig` gains an optional `workingFolder`, stored in the
conversation catalogue with the rest of the config, so it survives restart and
`resume()`. The session manager passes it to the agent session, which uses it as
the execution environment's `cwd` instead of `workspaces/<id>` under the data
directory; the conversation's durable state stays in the data directory.
Conversations without it keep their old workspace. The HTTP
`POST /api/conversations` parser only copies known fields, so clients cannot
set a working folder; only server code (a Production) can.

Test: `native-tools.spec.ts` "a conversation created with a working folder runs
its tools there, across restart" (write and `pwd` land in the folder, nothing in
the default workspace; after restart a relative `cat` still reads from the
folder; the config lists the folder). Full suite: 31 files, 201 tests pass;
`svelte-check` 0 errors.
