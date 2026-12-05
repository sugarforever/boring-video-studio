# Spec: Modular refactor of the desktop app

Status: ready-for-agent

## Problem Statement

The app grew by copying: three features (剪辑仔, Narration, Production) each
open their own SQLite file, keep their own process singleton, write files
atomically their own way, render Markdown their own way and stream an agent
conversation their own way. Production borrows file serving and the agent
panel from 剪辑仔, which the roadmap will migrate into Production (step 6), so
removing 剪辑仔 would break Production. The two largest feature files
(`productions.ts`, `ArtifactView.svelte`) mix several responsibilities, and
global button CSS forces 150+ `!important` overrides in feature components.

## Solution

Shared modules for what every feature needs, and one enforced rule: **a feature
imports only from shared code, never from another feature.** Then split the
large feature modules behind their existing public interfaces, so the
HTTP-seam tests keep guarding behaviour throughout.

Features and their paths:

| Feature    | Paths |
| ---------- | ----- |
| cut        | `lib/cut/`, `lib/server/cut/`, `lib/components/cut/`, `routes/cut/`, `routes/cut-runtime/`, `routes/api/cut/` |
| production | `lib/productions.ts`, `lib/server/productions/`, `lib/components/production/`, `routes/productions/`, `routes/api/productions/` |
| narration  | `lib/server/narration/`, `routes/record/`, `routes/api/narration/` |

Everything else under `app/src` is shared.

## Out of scope

- 剪辑仔 internals (`preview-runtime.js`, `HyperframesPlayer`): replaced in
  roadmap step 2 and migrated in step 6.
- ChatOllama-derived modules (knowledge, mcp, runtime) beyond adopting the
  shared helpers where it is a one-line change.
- `SettingsPage.svelte` split and Svelte 4 → runes migration: done
  opportunistically when those files are next touched.

## Tickets

Batch 1 (foundations): 01–04. Batch 2 (before roadmap step 2): 05–06.
Batch 3: 07–09. Needs a decision: 10.

## Testing

Behaviour-preserving refactors are guarded by the existing suites:
`pnpm vitest run`, `pnpm check`, `pnpm test:ui`. New shared modules get tests
at their own public interface; the feature boundary gets a test that fails on
a cross-feature import.
