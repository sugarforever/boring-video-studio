# Spatial layouts

Use when a scene explains objects, ownership, selection, alternative paths,
transfers, or a counted subset, or when repeated heading-and-card compositions
obscure those relationships. Start with the viewer's question, then read the
matching record in the [catalog](../assets/scene-patterns/catalog.json) and
inspect it in the [gallery](../assets/scene-patterns/gallery.html). The catalog
owns each pattern's selection conditions, inputs, spatial grammar and limits.

## Select and adapt

1. **Define the event.** Write one viewer question, the entities and the
   relationship or change that answers it. Complete when each visible entity has
   a role and the scene has one explainable purpose.
2. **Select the relationship.** Use the routing table below and read the
   record's `useWhen`, `avoidWhen`, `spatialGrammar`, `inputs` and
   `constraints`. Complete when the spatial arrangement answers the question and
   the current renderer variant fits the event. Design another arrangement when
   none fits.
3. **Supply project content.** Replace the fictional `data` and run
   `ScenePatterns.validate`. Complete when validation passes and every label,
   icon, quantity and action describes the intended entity. A different shape,
   transfer direction or object count may require a renderer change. Validate
   the changed implementation and actual content together.
4. **Establish evidence.** Follow [screen evidence](screen-evidence.md) for
   quotations and recorded operations. For comparisons, share conditions and
   define symbols. For quantities, state the unit, denominator and source.
   Complete when a reviewer can distinguish observed evidence from illustration
   and trace factual claims to supplied sources.
5. **Inspect the sequence.** Review the start, every state change and the end,
   then seek backward. Complete when required content remains readable at the
   delivery size, connections meet their objects, actions follow causes and the
   same time produces the same state. Keep the project's subtitle region clear.
6. **Integrate with narration.** Preserve entity identity across adjacent scenes
   and retime to the approved speech. Complete under the existing
   [scene review contract](../../boring-video/references/hyperframes-review-project.md),
   with actual content and recorded limitations. Eight-second examples establish
   order, not production duration.

## Route by relationship

| Viewer needs to understand                        | Pattern ID             |
| ------------------------------------------------- | ---------------------- |
| Organizing discrete objects                       | `object-field`         |
| One center associated with several peers          | `hub-spoke`            |
| Topics with one active explanation                | `rail-stage`           |
| A source beside the passage or claim it supports  | `evidence-pair`        |
| A collection with the selected member expanded    | `inventory-detail`     |
| The same participants before and after a transfer | `before-after-handoff` |
| The same input taking alternative paths           | `route-comparison`     |
| A source or operation requiring most of the frame | `evidence-takeover`    |
| A counted whole and a highlighted subset          | `quantity-field`       |
| Comparable options against shared binary criteria | `capability-matrix`    |

A hub expresses association; message order needs an ordered sequence. A route
comparison expresses alternatives; successive stages need a workflow. Preserve
these distinctions when assigning arrows or motion.

## Renderer variants

These records use `renderer: "spatial"` and `heading: "object-led"`. Their text,
entity icons and evidence labels come from `data`. They share the existing
themes, light/dark modes, preflight and selection format. A scene title can be
composed in the production project when it serves the explanation. These
variants have no universal heading slot, `copy` replacement map or generic
`media` slot.

```js
const scene = ScenePatterns.render(
  element,
  "hub-spoke",
  {
    data: {
      subject: "编辑工作台",
      items: ["选题", "采访", "校对", "排版"],
      center_icon: "cpu",
      item_icons: ["file-text", "file-text", "check", "file-text"],
    },
  },
  { theme: "claude-warm", mode: "light", time: 4 },
);
scene.setTime(1.5);
```

The current object field and inventory detail use paper shapes. The handoff
variant shows a receipt moving from the right participant to the left. The route
variant compares direct delivery with one intermediate stop. The binary matrix
has three options and four criteria. Follow the selected catalog record for
supported inputs; change the renderer when the intended relationship exceeds its
variant. Paper labels in `object-field` wrap at seven graphemes per line. Other
text surfaces also receive a glyph-width preflight check: wide letters can exceed
available space even within the catalog's display-column budget. Shorten or
redesign content that fails either check, then inspect with the final fonts.

`evidence-pair.data.primary_src` optionally contains an image URL resolved from
the hosting page; its attribution remains visible. `evidence-takeover` draws
illustrative text and focus movement. For real operations, replace that evidence
surface with actual media in the production project; use `/record-terminal` for
terminal execution. Its example is not an execution recording.

## Maintain

Edit selection rules, example inputs and display budgets in `catalog.json`; edit
geometry and structural validation in `spatial-patterns.js`. Keep the executable
checks consistent with the catalog's input contract. The existing catalog
builder generates browser data and layout bundles. The SVG uses the existing
theme tokens and fonts; `spatial-icons.js` contains a small Lucide subset with
its license beside it.

Run the gallery audit for all advertised styles and modes. Run
`verify_spatial_patterns.cjs` for representative state changes, invalid inputs,
interleaved themes and edited gallery inputs. Automated bounds and seeking
checks establish those properties only; visually inspect the actual content
before production acceptance. Keep reference-video captures, timestamps and
project-specific examples in the consuming project's research directory.
