# Spatial layout review

Reviewed 2026-11-28. The new ten patterns extend the existing gallery from 25 to
35 records. Their examples use fictional editorial, delivery and community
scenarios. Episode content and third-party reference frames are excluded from
the installable library.

## Agent entry point

Read the [spatial layout guide](../../../skills/boring-video/to-scenes/references/spatial-layouts.md)
when choosing an arrangement for objects, ownership, selection, transfers,
alternative paths, quantities or evidence focus. The guide provides an ordered
selection process with completion criteria. Each catalog record owns its
selection conditions, spatial grammar, input contract and display budgets.

## Execution checks

Run from `skills/boring-video/to-scenes` with Playwright available. Each Node
command also accepts an absolute Playwright module path as its last argument.

```sh
python3 scripts/build_scene_catalog.py --check
node scripts/verify_scene_gallery.cjs
node scripts/verify_spatial_patterns.cjs
node scripts/verify_scene_validation.cjs
node scripts/verify_scene_modes.cjs
```

Results:

- Generated catalog and layouts agree: 35 records.
- Gallery audit: 280 style/mode variants passed text bounds, resolved bindings
  and direct/sequential/backward seeking. Existing data, source-panel, media,
  reveal and gallery editing checks passed.
- Spatial audit: ten patterns at seven times each; 14 invalid-input cases
  rejected while retaining the previous preview and original inputs. Quantity
  denominator changes, literal text, interleaved theme instances and edited
  gallery inputs passed.
- Additional checks passed for selection-arrow alignment with the active row
  and at least 4.5:1 text contrast on the two accent-filled label surfaces in
  every supported style/mode.
- Existing content preflight, CLI exit-code and light/dark checks passed.
- Markdownlint passed for the modified skill and reference documents;
  `git diff --check` passed.

## Visual inspection

Inspected four-second contact sheets for all 80 new pattern/style/mode
combinations. This caught labels disappearing on monochrome accents and a
selection connector remaining at a fixed height. The renderer now chooses
contrasting label ink, aligns the connector with the active row, and terminates
hub connections outside the peer glyphs. Added regression checks for contrast
and selection alignment; reinspected the corrected light and monochrome-dark
sheets.

![Ten patterns in BlockFrame light](preview-light.jpg)

![Ten patterns in Swiss Minimalism dark](preview-dark.jpg)

To export individual full-resolution proofs outside the skill package:

```sh
SCENE_PROOF_DIR=/tmp/spatial-proofs node scripts/verify_spatial_patterns.cjs
```

## Limits

These are bounded, seekable design examples at 1920×1080 with reserved subtitle
space. Catalog records describe the supported counts and variants. The evidence
focus example draws illustrative text; it is not a terminal recording. Production
requires actual sources, narration timing, appropriate entity shapes and the
existing project scene-review gate. Theme colors and fonts adapt through the
existing tokens; SVG geometry remains the selected pattern's own geometry.
