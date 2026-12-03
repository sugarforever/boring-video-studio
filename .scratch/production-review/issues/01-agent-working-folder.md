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

- [ ] A conversation can be created with an explicit working folder outside the app's data directory, and the agent's commands run there.
- [ ] The chosen working folder survives restart and runtime recovery.
- [ ] Conversations created without one keep their current working directory; existing Chat and 剪辑仔 tests pass unchanged.
- [ ] `pnpm test` and `pnpm check` pass.

## Comments
