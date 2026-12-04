// Text Anchors: a Comment points at the exact words of an Artifact's Markdown
// source, with a little context on each side (glossary: Anchor). The rendered
// view is mapped back to source positions, so a selection made there and a
// highlight drawn there use the same Anchor as the source view.

import type { TextAnchor } from "$lib/productions";

/** A rendered text node and the source range its characters came from. */
export type Segment = { node: Text; start: number; end: number };

const CONTEXT = 40;

/**
 * Map each rendered text node to where its text appears in the source, in
 * order. Nodes whose text the renderer changed (entities, typographic
 * replacements) are left unmapped and cannot carry an Anchor.
 */
export function mapRendered(container: HTMLElement, source: string): Segment[] {
  const segments: Segment[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let cursor = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const text = node.data;
    if (!text) continue;
    const at = source.indexOf(text, cursor);
    if (at < 0) continue;
    segments.push({ node, start: at, end: at + text.length });
    cursor = at + text.length;
  }
  return segments;
}

/**
 * The source range a DOM selection covers, or undefined when it covers no
 * mapped text. A selection across several rendered nodes that starts or ends
 * exactly at a node's edge takes in the inline markup beside it on the same
 * line, so "reusable procedure" quotes `**reusable** procedure`, not
 * `reusable** procedure`.
 */
export function selectionToSource(
  range: Range,
  segments: Segment[],
  source?: string,
): { start: number; end: number } | undefined {
  let first = -1;
  let last = -1;
  let start = Infinity;
  let end = -Infinity;
  segments.forEach((segment, index) => {
    if (!range.intersectsNode(segment.node)) return;
    const from = segment.node === range.startContainer ? range.startOffset : 0;
    const to = segment.node === range.endContainer ? range.endOffset : segment.node.length;
    if (to <= from) return;
    if (segment.start + from < start) [start, first] = [segment.start + from, index];
    if (segment.start + to > end) [end, last] = [segment.start + to, index];
  });
  if (!(end > start)) return;
  if (source !== undefined && first !== last) {
    const before = first > 0 ? segments[first - 1].end : 0;
    if (start === segments[first].start && !/\n/.test(source.slice(before, start))) start = before;
    const after = last < segments.length - 1 ? segments[last + 1].start : source.length;
    if (end === segments[last].end && !/\n/.test(source.slice(end, after))) end = after;
  }
  return { start, end };
}

/** An Anchor for a source range, trimmed of surrounding whitespace. */
export function anchorFor(source: string, range: { start: number; end: number }): TextAnchor | undefined {
  let { start, end } = range;
  while (start < end && /\s/.test(source[start])) start++;
  while (end > start && /\s/.test(source[end - 1])) end--;
  if (end <= start) return;
  return {
    quote: source.slice(start, end),
    prefix: source.slice(Math.max(0, start - CONTEXT), start),
    suffix: source.slice(end, end + CONTEXT),
  };
}

function sharedSuffix(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}
function sharedPrefix(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/** Where an Anchor's words are in the source: the occurrence whose context fits best. */
export function locate(source: string, anchor: TextAnchor): { start: number; end: number } | undefined {
  let best: { start: number; score: number } | undefined;
  for (let at = source.indexOf(anchor.quote); at >= 0; at = source.indexOf(anchor.quote, at + 1)) {
    const score =
      sharedSuffix(source.slice(Math.max(0, at - anchor.prefix.length), at), anchor.prefix) +
      sharedPrefix(source.slice(at + anchor.quote.length, at + anchor.quote.length + anchor.suffix.length), anchor.suffix);
    if (!best || score > best.score) best = { start: at, score };
  }
  return best && { start: best.start, end: best.start + anchor.quote.length };
}

/**
 * Wrap the rendered text that each range covers in <mark> elements carrying the
 * ids of every Thread over it, so overlapping Anchors stay distinguishable.
 */
export function highlight(segments: Segment[], ranges: { id: string; start: number; end: number }[]) {
  for (const segment of segments) {
    const cuts = new Set<number>();
    for (const range of ranges) {
      if (range.end <= segment.start || range.start >= segment.end) continue;
      cuts.add(Math.max(range.start, segment.start));
      cuts.add(Math.min(range.end, segment.end));
    }
    if (!cuts.size) continue;
    cuts.add(segment.start);
    cuts.add(segment.end);
    const points = [...cuts].sort((a, b) => a - b);
    // Split from the end so earlier offsets stay valid.
    const pieces: { node: Text; start: number; end: number }[] = [];
    for (let i = points.length - 2; i >= 0; i--) {
      const piece = i === 0 ? segment.node : segment.node.splitText(points[i] - segment.start);
      pieces.unshift({ node: piece, start: points[i], end: points[i + 1] });
    }
    for (const piece of pieces) {
      const ids = ranges.filter((r) => r.start < piece.end && r.end > piece.start).map((r) => r.id);
      if (!ids.length || !piece.node.data) continue;
      const mark = document.createElement("mark");
      mark.className = ids.length > 1 ? "anchor overlap" : "anchor";
      mark.dataset.threads = ids.join(" ");
      piece.node.replaceWith(mark);
      mark.append(piece.node);
    }
  }
}
