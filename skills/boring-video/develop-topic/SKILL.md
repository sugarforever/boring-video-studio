---
name: develop-topic
description: Use when a content-driven video has a candidate topic but still needs research, experiments, a defensible thesis, or a settled scope before an article or video beats can be written.
---

# Develop topic

Turn a candidate topic into a content contract. The work is ready for writing only when the argument, evidence, and boundaries no longer need to be invented downstream.

## Scope

Start from one candidate topic or a small, naturally bounded set. When several nearby directions remain, compare them lightly for audience value, novelty, verifiability, demonstrability, author fit, and overclaiming risk; ask the user to choose before deep research. Open-ended trend scanning and maintaining an idea backlog stay outside this skill.

## Evidence workspace

Create a `content/` directory in the video project:

```text
content/
|-- RESEARCH.md
|-- TOPIC.md
`-- experiments/
```

Use `RESEARCH.md` for sourced facts, interpretations, disagreements, unknowns, rejected directions, and links to primary material. Keep collection separate from editorial selection.

Treat a claim as material when it affects whether the subject works, matters to the audience, differs from an alternative, can be demonstrated, or remains valid within the stated scope. Support it with a source or experiment strong enough for that exact claim; label weaker evidence `provisional` rather than silently stretching it.

When a claim needs runnable evidence, perform the smallest experiment that can settle it and write `content/experiments/<name>.md` with the question, method, samples, environment, command, results, limitations, and conclusions the result supports. Keep code and raw data in the project that owns them; record their paths and Git revision instead of copying them into the video project.

## Content contract

Write `content/TOPIC.md`:

```markdown
---
audience: ...
core_question: ...
thesis: ...
scope: ...
voice:
  language: ...
  skills: []
  documents: []
  unavailable: []
  status: resolved | assumed
---

# Working title

## Reader promise

## Argument

### A01 - Claim
- role: Why this claim exists in the argument
- claim: The exact proposition
- evidence: Links to RESEARCH.md headings or experiment reports
- confidence: established | provisional
- boundary: What the evidence does not establish

## Out of scope

## Open questions

## Alternate titles
```

Resolve voice sources in this order: explicit user direction, project or brand guidance, an available writing-style skill matching the language and content type, visible user preferences, writing samples, then a clear explanatory default. Record the sources actually used and persist requested but unavailable sources under `voice.unavailable`; do not assume unavailable memory or a hidden profile.

## Review

`TOPIC.md` belongs to the **What to Say** Review Point with the Article and the Narration; the user reviews them together ([Review Points and Gates](../boring-video/references/review-points.md)). A title may keep changing, but audience, thesis, scope, argument, evidence, and conclusion boundaries are locked decisions: make them explicit enough that the user can judge them from the file.

Write no approval fields. Continue to `/to-article` once the contract is complete; do not stop for approval here unless the user asks to review the Topic first. When the user's Comments change a locked decision, revise `TOPIC.md` and carry the change through the Article and Narration before raising the next Review Request.

Before presenting `content/TOPIC.md` or any later revision, follow [`../boring-video/references/markdown-review.md`](../boring-video/references/markdown-review.md). Keep the canonical Markdown path as the current version and apply review feedback there.

The topic is complete when `TOPIC.md` states every locked decision, every material claim points to sufficient evidence, remaining open questions are non-blocking and visible, an article writer can draft without inventing facts, experiments, author position, argument, or scope, and the Markdown review completion criterion is satisfied.
