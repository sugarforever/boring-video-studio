# 02: Create and open Productions and talk to their agent

**What to build:** A Production mode joins the mode switcher beside Chat,
Narration Recording and 剪辑仔. The user sets a Productions folder (default
`~/Movies/Boring Video/`). Starting a Production from a Topic creates a readable
folder named by date and title under it, records the Brief there, and starts an
agent conversation whose working folder is the Production folder, seeded with
the request so the agent begins the Boring Video skills. The user can also open
any existing folder as a Production; a new conversation starts there and the
agent recovers progress from the files. A Production list shows each one with
its title and last change. A chat panel beside the Production talks to its
agent, reusing the existing durable queue: messages sent while the agent works
wait their turn, and Stop halts the current work.

**References:** `.scratch/production-review/spec.md` (User Stories 1–2, 7–13,
43–44; Implementation Decisions: Production store, Mode registry, Agent
bridge); `docs/contexts/production/GLOSSARY.md` (Mode, Production, Starting
Point, Brief).

**Blocked by:** 01 (Let an agent conversation work in any folder).

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test` through the Production HTTP API with a
real temporary Productions folder and the agent faked at the runtime edge;
`pnpm check`; the UI smoke reaches the Production mode.

- [ ] Production appears in the mode switcher; 剪辑仔 stays as its own mode.
- [ ] The Productions folder is a setting with the default above, and changing it affects only new Productions.
- [ ] Starting from a Topic creates a date-and-title folder with a Brief and a conversation working in that folder, and sends the agent the request.
- [ ] Opening an existing folder makes it a Production without moving or rewriting its files.
- [ ] The Production list survives restart and is rebuildable from the folders.
- [ ] The chat panel queues messages while the agent works, and Stop halts it.
- [ ] `pnpm test` and `pnpm check` pass.

## Comments
