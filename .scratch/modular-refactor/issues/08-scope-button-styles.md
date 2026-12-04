# 08: Scope the global button styles

**What to build:** `style.css` styles every `button:not([data-slot])`, so
feature components override it with 150+ `!important` declarations. Scope the
global rule to the pages that rely on it (or move them to `ui/button`), then
delete the overrides.

**References:** `spec.md`.

**Status:** ready-for-agent

**Verification (runnable):** `pnpm test:ui` screenshots of chat, Settings,
剪辑仔 and Production look unchanged; no `!important` remains for buttons in
feature components.

- [ ] The global button rule no longer reaches feature components.
- [ ] The overrides are gone and the pages look the same.
