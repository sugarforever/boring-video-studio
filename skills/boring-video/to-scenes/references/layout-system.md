# Layout system

Use for every 16:9 scene: the frame, safe areas, grid, spacing and type sizes
that scene HTML takes its numbers from. Themes own colour, fonts, borders and
radii; this scale is shared by every theme. Project design truth (`frame.md`)
may override values; otherwise these apply.

`window.SceneScale` in [themes.js](../assets/scene-patterns/themes.js) holds
the values. Pattern renders set them on the scene root as `--bv-*` CSS
variables; production scenes declare the same variables (`SceneScale.vars()`).

## Frame and safe areas (1920x1080)

| Area | Value | Rule |
| --- | --- | --- |
| Content box | x 128–1792, y 96–904 (1664 × 808) | Readable text and its containers stay inside. `--bv-margin-x/top/bottom` = 128/96/176 |
| Subtitle band | y 904–1026 | Subtitles only; no scene content |
| Graphic safe (EBU R95, 5%) | 96 / 54 inset | Nothing readable outside, including labels over full-bleed media. Shadows and decoration may cross the content box but not this |
| Action safe (3.5%) | 67 / 38 inset | Meaningful motion stays inside |

Full-bleed evidence (recordings, photos, `evidence-takeover`) may reach the
frame edge; its annotations and focus frames still keep to the content box.

## Grid

12 columns of 102px with 40px gutters fill the content box exactly. Common
splits: 6+6 (812 each), 4+4+4 (528), 3×4 (386), 8+4 (1096 + 528),
7+5 (954 + 670). Derive widths and x positions from column lines; computed
geometry that cannot (chart ticks, connector endpoints) states its calculation.

## Spacing

`gap`, `padding` and `margin` use only `--bv-space-1…11`:

| Token | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| px | 4 | 8 | 12 | 16 | 24 | 32 | 40 | 48 | 64 | 96 | 128 |

Typical use: 4–12 inside a component; 16 between a title and its text; 24
between elements in a card; 32 card padding; 40 gutters and heading-to-content;
48–64 between blocks. Write a negative step as `calc(-1 * var(--bv-space-5))`.

## Type sizes

`font-size` uses only `--bv-fs-*`:

| Role | px | Line height | Use |
| --- | --- | --- | --- |
| `label` | 24 | 1.2 | Axes, units, sources, evidence labels. Smallest text on screen |
| `body-sm` | 28 | 1.45 | Secondary card text |
| `body` | 32 | 1.45 | Card body, list items (Chinese body up to 1.5) |
| `title-sm` | 40 | 1.25 | Card titles, node names |
| `title` | 48 | 1.2 | Block titles, comparison sides |
| `headline` | 64 | 1.15 | Secondary scene titles |
| `headline-lg` | 80 | 1.12 | Scene titles |
| `display` | 96 | 1.05 | Metrics, verdict lines |
| `display-lg` | 128 | 1.0 | One large number or word |
| `display-xl` | 160 | 1.0 | Chapter numbers, opening type |
| `mega` | 240 | 0.95 | One full-frame number |

- Weights come from the theme (`dw`, `nw`); the scale sets size only.
- At most three roles on screen at once, not counting `label`; adjacent roles
  (40/48, 80/96) do not share a screen.
- When text does not fit, cut copy or change the layout; never go below
  `label`.
- Sizes above 240 carry `data-scale-exempt="<reason>"` on their element.
- In Chinese headlines that may wrap, prefer `word-break: keep-all;
  overflow-wrap: anywhere` so lines break at punctuation first.

## Lines

Meaningful lines (borders, connectors, axes) are at least 2px; 1px is
decoration that compression may erase.

## Spatial renderer

`spatial-patterns.js` draws in a world scaled by `WORLD_SCALE` (0.88). Its
authored SVG font sizes snap so the on-screen size lands on the type scale.
Its geometry is not yet on the 12-column grid.

## Check

`node scripts/verify_layout_scale.cjs` fails on any layout `font-size`,
`gap`, `padding` or `margin` off the scale. In scene review, also check column
alignment, the number of type roles on screen, and the safe areas and subtitle
band at delivery size.
