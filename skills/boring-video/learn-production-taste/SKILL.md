---
name: learn-production-taste
description: Use after a video production, or to prune taste files, to save the user's repeated production and publishing preferences as approved defaults and review rules that later episodes load.
---

# Learn production taste

Turn the user's production corrections into `PRODUCTION-TASTE.md` at the project root: a parameter block that intake reads, and taste rules that scene and video reviews check against. Publishing-copy preferences go to `PUBLISHING-TASTE.md` by the same flow. The flow follows [`learn-writing-taste`](../learn-writing-taste/SKILL.md).

## 1. Collect

From the current session, sessions the user names, the existing taste files, and sources the user points to (agent memory files, notes), record each explicit correction, repeated request, rejection, or confirmed choice: the quote or before/after, its source, and any reason given.

Imported items are candidates only. Agent suggestions, silence, and approval of a whole video are not evidence.

## 2. Classify

- **Parameter:** a value that recurs across episodes and fits a key in [Taste files](references/taste-files.md).
- **Rule:** a reusable judgment for a stage, such as "reveal a connector only when the narration reaches it".
- **Publishing:** a rule for titles, descriptions, chapters, or platform copy.
- **Writing:** an article or narration prose preference; hand it to `learn-writing-taste`.
- **Local:** this episode only; skip.
- **Covered / Conflict / Unresolved:** sharpen the existing entry, ask which applies, or ask.

Scope each rule at the narrowest level the evidence supports (stage, format, series). Use the user's reason, or "Reason not stated".

## 3. Propose and save

Show a diff of each taste file in the format of [Taste files](references/taste-files.md), with skipped items and questions, and wait for approval by ID. Then write only approved entries, preserve unrelated ones, and add one pointer to the project `AGENTS.md`:

> Production defaults live in the parameter block of `PRODUCTION-TASTE.md`; check scenes and videos against its rules, and publishing copy against `PUBLISHING-TASTE.md`.

Store minimal evidence excerpts and no personal data.

## Prune

`learn-production-taste prune`: propose merging duplicates, fixing scopes, resolving conflicts, and removing unsupported or obsolete entries. Same approval flow.
