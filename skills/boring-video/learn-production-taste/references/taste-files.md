# Taste files

Illustrative format; entries come only from approved user evidence. Keep stable IDs so updates and prunes can refer to them.

## Parameter block schema

One fenced `yaml` block under `## Parameters` in `PRODUCTION-TASTE.md`. Omit unset keys; a current request overrides any value.

| Key | Type | Meaning |
| --- | --- | --- |
| `narration_speed` | number | Playback multiplier applied to narration audio, e.g. `1.1` |
| `cover_hold_s` | number | Seconds the cover holds at the start |
| `end_cta_s` | number | Seconds of the closing call to action |
| `cover_ratios` | list of `W:H` | Cover ratios to produce |
| `master_resolution` | `WxH` | Resolution of the master export |
| `burned_subtitles` | boolean | Also export a version with burned-in subtitles |
| `recording_script` | `plain-text` \| `markdown` | Format of the script handed to recording |

Add a key only when a parameter recurs and none fits; give it a type and meaning in the file.

## Proposal

| ID | Evidence | Scope | Proposed entry | Reason | File |
| --- | --- | --- | --- | --- | --- |
| P01 | Quote or before/after; source | All episodes | `narration_speed: 1.1` | Reason or "Reason not stated" | PRODUCTION-TASTE.md |

## PRODUCTION-TASTE.md

````markdown
# Production taste

## Parameters

```yaml
narration_speed: 1.1        # P01
cover_hold_s: 2             # P02
cover_ratios: ["16:9", "4:3"]  # P03
burned_subtitles: true      # P04
```

| ID | Evidence | Reason |
| --- | --- | --- |
| P01 | YYYY-MM-DD, session: "speed the recording up to 1.1x" | Reason not stated |

## Rules

### R01 — Reveal connectors with the narration

- Scope: to-scenes, diagram scenes.
- Rule: Show an arrow or connector only when the narration reaches the relation it draws.
- Reason: Early lines spoil the explanation.
- Evidence: YYYY-MM-DD, SCENES.md#s03, user correction: "the arrows appear before I talk about them".
````

`PUBLISHING-TASTE.md` uses the same `## Rules` format, with IDs `U01`, `U02`, and scopes such as titles, descriptions, chapters, or a platform.
