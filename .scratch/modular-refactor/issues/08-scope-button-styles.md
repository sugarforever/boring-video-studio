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

- [x] The global button rule no longer reaches feature components.
- [x] The overrides are gone and the pages look the same.

**Done:** the base button rules in `style.css` (and `font: inherit` for
buttons) are wrapped in `:where()`, so they have no specificity and any
component class wins; `button.primary`, `.subtle`, `.icon-button` and
`:disabled` keep theirs. All `!important` in feature components is gone
(HyperframesPlayer's own iframe rule stays). Checked by recording every
button's computed style through the UI smoke before and after: no
difference beyond run-to-run noise (transitions, hover timing, random ids).
Hover: component backgrounds already beat the old hover rule only with
`!important`; no remaining component button sets a background without one.
