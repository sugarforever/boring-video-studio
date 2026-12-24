# Taste review record

Before a stage's Review Request, check its output against every rule in its taste source and record the result. Without the record the stage is not complete.

| Stage | Taste source | Record |
| --- | --- | --- |
| `/to-narration` | Writing profile resolved by `BRIEF.md` or `AGENTS.md` | `NARRATION-REVIEW.md` |
| `/to-scenes` | `## Rules` of `PRODUCTION-TASTE.md` | `SCENES-REVIEW.md` |
| `/to-video` | `## Rules` of `PRODUCTION-TASTE.md` | `VIDEO-REVIEW.md` |

One row per rule, in source order. Revise the record with its output.

```markdown
# Narration taste review

Source: <taste file path>
Reviewed: NARRATION.md

| Rule | Result | Changes |
| --- | --- | --- |
| W01 — Concrete subjects | Changed | b02-p01: "it improved" → "the build took 40 s instead of 3 min" |
| W02 — No rhetorical questions | Not applicable | No questions in the draft |
| W03 — Short sentences | Passed | No sentence over the profile limit |
```

`Result` is `Changed`, `Passed` or `Not applicable`; `Changes` gives the anchor or scene and what changed, or why the rule passes or does not apply.
