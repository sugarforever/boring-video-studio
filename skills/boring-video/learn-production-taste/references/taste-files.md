# Taste files

Illustrative format. Keep IDs stable.

## Parameters

One `yaml` block under `## Parameters` in `PRODUCTION-TASTE.md`. Omit unset keys; the current request overrides.

| Key | Type | Meaning |
| --- | --- | --- |
| `narration_speed` | number | Narration playback multiplier, e.g. `1.1` |
| `cover_hold_s` | number | Seconds the cover holds at the start |
| `end_cta_s` | number | Seconds of the closing call to action |
| `cover_ratios` | list of `W:H` | Cover ratios to produce |
| `master_resolution` | `WxH` | Master export resolution |
| `burned_subtitles` | boolean | Also export a burned-in-subtitle version |
| `recording_script` | `plain-text` \| `markdown` | Script format for recording |

A recurring value with no key gets a new key, documented in the file.

## Proposal

| ID | Evidence | Scope | Entry | Reason | File |
| --- | --- | --- | --- | --- | --- |
| P01 | Quote; source | All episodes | `narration_speed: 1.1` | Not stated | PRODUCTION-TASTE.md |

## PRODUCTION-TASTE.md

````markdown
# Production taste

## Parameters

```yaml
narration_speed: 1.1   # P01
cover_ratios: ["16:9", "4:3"]   # P02
```

| ID | Evidence | Reason |
| --- | --- | --- |
| P01 | YYYY-MM-DD, session: "speed the recording up to 1.1x" | Not stated |

## Rules

### R01 — Reveal connectors with the narration

- Scope: to-scenes, diagrams.
- Rule: Show an arrow only when the narration reaches the relation it draws.
- Reason: Early arrows spoil the explanation.
- Evidence: YYYY-MM-DD, SCENES.md#s03: "the arrows appear before I talk about them".
````

`PUBLISHING-TASTE.md` uses the same `## Rules` format with IDs `U01`, `U02`.
