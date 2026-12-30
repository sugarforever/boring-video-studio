# Scene patterns

Choose a pattern by viewer question in the
[gallery](../assets/scene-patterns/gallery.html), then select a style and
light/dark mode. Cases use fictional data and original artwork. Replace their
content and conclusions with project evidence; `FRAME.md` controls production
appearance. Existing [scene presets](scene-presets.md) retain their bounds and
timing rules.

For object relationships, selection, handoffs, alternative paths, quantities, or
repetitive heading-and-card compositions, read
[spatial layouts](spatial-layouts.md). Select by the relationship the viewer
must understand; each catalog record carries its own use conditions and renderer
limits.

## Use

1. Spatial records use `data` for all visible text and icons, as defined by
   their catalog entries. Other records use `data` for structured values and
   **读取当前文字槽** for visible copy; keys remain the template’s original
   text. Inspect both the hidden and revealed states of blind comparisons.
2. Before scene generation, pass [content preflight](content-preflight.md).
   Resolve reported issues through its user-confirmation workflow.
3. Copy the selection into the scene record: ID, revision, props, theme, mode,
   duration, ratio, and background. Preserve the entire `scene-patterns` asset
   directory with the project. Revisions belong to each pattern: the new spatial
   records start at revision 1. For earlier heading-led patterns, revision 2
   selections require their original implementation; revision 3 changes props
   and example content.
4. Implement the event in HyperFrames, align reveals and holds with narration,
   and pass
   [scene review](../../boring-video/references/hyperframes-review-project.md)
   with actual content.

All patterns support all four styles in both modes. The gallery provides opaque
1920×1080 scenes with deterministic staged reveals. Its eight-second preview is
a design reference; production timing, voice, camera moves, exits, and other
ratios require project implementation and review.

## Renderer

Load `patterns.css`, then `catalog.js`, `themes.js`, `layouts.js`,
`validation.js`, `spatial-icons.js`, `spatial-patterns.js`, and `patterns.js` in
order.

```js
const scene = ScenePatterns.render(
  element,
  "metric-scorecard",
  {
    title: "本次测试结果",
    copy: { "同为 100 单": "同为 50 单" },
    data: { metrics: [["总耗时", "分钟", 40, 30]] },
  },
  { theme: "blockframe", mode: "dark", time: 4 },
);
scene.setTime(1.5); // local seconds; direct and backward seeking
```

For heading-led records, `title` replaces the marked heading; `copy` replaces
exact trimmed text nodes literally, preserving adjacent styled spans. `data`
shallowly overrides the selected case; arrays replace all items. Keep chart
labels, units, and narrative conclusions consistent with new values. `source` is
selection metadata, not a visible citation; add citations through copy or the
project layout.

Use the case's fields and item counts as the layout budget. Price pairs require
two plans; blind pairs require two nonnegative vote counts with a positive
total; test matrices require three values per row and `best: 'min' | 'max'`;
temperature charts require twelve two-hour samples within `min`/`max`. Scale
maxima are positive, and values stay within their declared scales. Longer copy
or extra rows require layout review.

For source tables, demo stages, and presenters, `media.primary: {src, alt}`
replaces the illustration with a contained image. Blind comparisons use
`media.a` and `media.b`. Paths resolve from the hosting page.

For terminal, code, JSON, XML, or editor layouts, read
[source panels](source-panels.md).

## Maintain

Edit selection rules, example inputs and display budgets in `catalog.json`,
theme tokens and `SceneScale` in `themes.js`, and heading-led geometry in
`layouts/*.html`, whose sizes come only from the
[layout system](layout-system.md)'s `--bv-*` variables. Spatial geometry and
structural validation live in `spatial-patterns.js`; it draws at `WORLD_SCALE`,
so its type snaps to the scale on screen and its x positions come from
`COL(k)` and `SPAN(n)`. `node scripts/verify_layout_scale.cjs` checks layouts
and the preset `samples/`.
Update the relevant checks to cover changed behavior. Run
`python3 scripts/build_scene_catalog.py` from `to-scenes`; `--check` detects
stale generated catalog and layout bundles.

Run `node scripts/verify_spatial_patterns.cjs` for spatial-state and input
checks. Run `node scripts/verify_scene_gallery.cjs` with Playwright installed,
or pass its absolute module path. It checks all style/mode combinations for text
bounds, resolved bindings, and deterministic seeking, plus data/reveal/edit
interactions. Visually inspect every combination and record findings separately
from catalog metadata before accepting a redesign.

For reference analysis, sample the full video and adjacent states around
distinct layouts. Keep source timestamps, frames, and attribution outside the
distributable library; build independent cases and assets.
