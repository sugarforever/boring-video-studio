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

- [x] Production appears in the mode switcher; 剪辑仔 stays as its own mode.
- [x] The Productions folder is a setting with the default above, and changing it affects only new Productions.
- [x] Starting from a Topic creates a date-and-title folder with a Brief and a conversation working in that folder, and sends the agent the request.
- [x] Opening an existing folder makes it a Production without moving or rewriting its files.
- [x] The Production list survives restart and is rebuildable from the folders.
- [x] The chat panel queues messages while the agent works, and Stop halts it.
- [x] `pnpm test` and `pnpm check` pass.

## Comments

Implemented on `claude/production-01-agent-working-folder`, after ticket 01.

- **Store.** A Productions store keeps an index in `productions.sqlite` in the
  app's data directory. The index records each Production's folder, its
  conversation and when it was created. The Productions folder setting lives
  there too and defaults to `~/Movies/Boring Video/`.
- **New Production.** Each one gets a folder named `YYYY-MM-DD-<title>`, with
  `-2`, `-3` and so on added if the name is taken. The folder holds:
  - `production.json`: schema, title, Starting Point and creation time, so the
    folder identifies itself;
  - `BRIEF.md`: the request and its Starting Point.
  The conversation is created with the folder as its working folder (ticket
  01), and the start message begins with `$boring-video`.
- **Opening a folder.** Opening an existing folder writes nothing into it. It
  starts a new conversation and asks the agent to recover progress from the
  files. Opening a folder that is already a Production returns that Production.
- **Rebuilding the list.** The Production list scans the Productions folder for
  `production.json` and adds any Production the index has lost. A Production
  found this way has no conversation until it is opened again, which starts one.
- **Routes.**
  - `GET` and `POST /api/productions`
  - `POST /api/productions/open`
  - `GET /api/productions/[id]`
  - `GET` and `PUT /api/productions/folder`
  New error codes `PRODUCTION_*` are registered with the API wrapper.
- **UI.**
  - The `/productions` page has the start form, the open-folder form, the
    Productions folder setting and the list.
  - The 剪辑仔 agent panel is reused with a `name` prop: "Agent" here, 剪辑仔
    there.
  - The mode switcher gains Production and lays its four modes out two by two
    so their labels fit.

Tests:
- `tests/productions.spec.ts` covers four cases through the route handlers,
  with a real temporary folder and the agent faked at the runtime edge:
  - starting from a Topic;
  - opening an existing folder;
  - the list surviving restart and being rebuilt;
  - the folder setting.
- The UI smoke now covers the Production mode: setting the folder, starting
  from a Topic, the agent reply, and `BRIEF.md`. It also expects 14 bundled
  skills, because main added `learn-writing-taste`.
- Full suite: 32 files, 205 tests pass. `pnpm check` reports 0 errors.
  `pnpm test:ui` passes.
