# Spatial layouts

Select by the relationship the viewer must understand. The
[catalog](../assets/scene-patterns/catalog.json) owns each pattern's selection
conditions, inputs, spatial grammar and limits; the
[gallery](../assets/scene-patterns/gallery.html) shows its behavior.

## Select and adapt

1. **Define the event.** Write one viewer question, the entities and the
   relationship or change that answers it. Complete when each visible entity has
   a role and the scene has one explainable purpose.
2. **Select the relationship.** Use the routing table below and read the
   record's `useWhen`, `avoidWhen`, `spatialGrammar`, `inputs` and
   `constraints`. Complete when every required entity and relationship maps to
   a supported position, connection or state change within the record's limits.
   Design another arrangement when none fits.
3. **Supply project content.** Replace the fictional `data` and run
   `ScenePatterns.validate`. Complete when validation passes and every label,
   icon, quantity and action describes the intended entity. A different shape,
   transfer direction or object count may require a renderer change. Validate
   the changed implementation and actual content together. Resolve both column
   and glyph-width failures; wide letters can exceed the available space even
   within a display-column budget.
4. **Establish evidence.** Follow [screen evidence](screen-evidence.md) for
   quotations and recorded operations. For comparisons, share conditions and
   define symbols. For quantities, state the unit, denominator and source.
   Complete when a reviewer can distinguish observed evidence from illustration
   and trace factual claims to supplied sources.
5. **Inspect the sequence.** Review the start, every state change and the end,
   then seek backward. Complete when required content remains readable at the
   delivery size with final fonts, connections meet their objects, actions follow
   causes and the same time produces the same state. Keep the project's subtitle
   region clear.
6. **Integrate with narration.** Preserve entity identity across adjacent scenes
   and retime to the approved speech. Complete under the existing
   [scene review contract](../../boring-video/references/hyperframes-review-project.md),
   with actual content and recorded limitations.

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
entity icons and evidence labels come from `data`. Compose a scene title in the
production project when it serves the explanation. These variants have no
universal heading slot, `copy` replacement map or generic `media` slot.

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

`evidence-pair.data.primary_src` optionally contains an image URL resolved from
the hosting page; its attribution remains visible. `evidence-takeover` draws
illustrative text and focus movement. For real operations, replace that evidence
surface with actual media in the production project; use `/record-terminal` for
terminal execution. Its example is not an execution recording.

For renderer changes, follow [scene-pattern maintenance](scene-patterns.md#maintain).
