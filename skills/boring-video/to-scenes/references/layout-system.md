# Layout system

The frame, grid, spacing and type sizes every 16:9 scene takes its numbers
from, shared by all themes (themes own colour, fonts, weights, borders and
radii). Project design truth (`frame.md`) may override any value.

`window.SceneScale` in [themes.js](../assets/scene-patterns/themes.js) holds
the values; `SceneScale.vars()` returns them as the `--bv-*` CSS variables
that pattern renders set on the scene root and standalone compositions (the
preset `samples/`, production scenes) declare in `:root`.

## Frame (1920x1080)

| Area | Value | Rule |
| --- | --- | --- |
| Content box | x 128–1792, y 96–904 (`--bv-margin-x/top/bottom` 128/96/176) | Text and its containers stay inside |
| Subtitle band | y 904–1026 | Subtitles only |
| Graphic safe (EBU R95, 5%) | 96 / 54 inset | Nothing readable outside; decoration may cross the content box but not this |
| Action safe (3.5%) | 67 / 38 inset | Meaningful motion stays inside |

Full-bleed media may reach the frame edge; its annotations keep to the content
box.

## Grid

12 columns of 102px with 40px gutters fill the content box. A span of `n`
columns is `142n − 40` wide (6 → 812, 4 → 528, 3 → 386); column `k` starts at
`x = 128 + 142(k − 1)`. Take widths and x positions from these; geometry that
cannot (chart ticks, connector endpoints) states its calculation. Draw SVG at
1 unit = 1 screen px (for a full-width diagram, `viewBox="128 0 1664 H"`), so
grid lines and font sizes keep their values.

## Spacing

`gap`, `padding` and `margin` use only `--bv-space-1…11` (grid column gaps
`--bv-gutter`); write a negative step as `calc(-1 * var(--bv-space-5))`.

| Token | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| px | 4 | 8 | 12 | 16 | 24 | 32 | 40 | 48 | 64 | 96 | 128 |

Typical: 4–12 inside a component, 16 title to text, 24 between card elements,
32 card padding, 40 heading to content, 48–64 between blocks.

## Type

`font-size` uses only `--bv-fs-*`:

| Role | px | Line height | Use |
| --- | --- | --- | --- |
| `label` | 24 | 1.2 | Axes, units, sources; the minimum |
| `body-sm` | 28 | 1.45 | Secondary card text |
| `body` | 32 | 1.45 (Chinese 1.5) | Card body, list items |
| `title-sm` | 40 | 1.25 | Card titles, node names |
| `title` | 48 | 1.2 | Block titles, comparison sides |
| `headline` | 64 | 1.15 | Secondary scene titles |
| `headline-lg` | 80 | 1.12 | Scene titles |
| `display` | 96 | 1.05 | Metrics, verdict lines |
| `display-lg` | 128 | 1.0 | One large number or word |
| `display-xl` | 160 | 1.0 | Chapter numbers, opening type |
| `mega` | 240 | 0.95 | One full-frame number |

- Text that does not fit gets shorter copy or another layout, never a size
  below `label`.
- A size above 240 carries `data-scale-exempt="<reason>"` on its element.
- Chinese headlines that may wrap use `word-break: keep-all; overflow-wrap:
  anywhere` so they break at punctuation.

## Lines

Meaningful lines (borders, connectors, axes) are at least 2px; compression may
erase 1px.
