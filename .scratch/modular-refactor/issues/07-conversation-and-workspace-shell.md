# 07: Shared conversation stream and workspace shell

**What to build:** The conversation stream (snapshot, EventSource, send, stop)
is written twice (chat page, agent panel); it becomes one rune module. The
剪辑仔 and Production pages share a shell (list, URL-synced selection, stale
response guard, agent-aware polling, agent drawer, 86 identical CSS lines); it
becomes one component and a polling helper. `api()` becomes `api<T>()`.

**References:** `spec.md`.

**Blocked by:** 02.

**Status:** ready-for-agent

**Verification (runnable):** `pnpm check`; `pnpm test:ui`.

- [x] One conversation module used by the chat page and the agent panel.
- [x] One workspace shell used by both mode pages.
- [x] `api<T>()` is typed.
- [x] `pnpm check` and `pnpm test:ui` pass.
