// Text Anchors over an Artifact's Markdown source (glossary: Anchor, Outdated).
// Pure functions shared by the server, which reports where each Thread sits in
// the current Artifact, and the viewer, which draws it there.

/** Where a text Comment points: the quoted words of the Markdown source, with context. */
export type TextAnchor = { quote: string; prefix: string; suffix: string };

const CONTEXT = 40;

export type SourceRange = { start: number; end: number };

/** An Anchor for a source range, trimmed of surrounding whitespace. */
export function anchorFor(source: string, range: SourceRange): TextAnchor | undefined {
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

/**
 * Where an Anchor's words are in the source: the occurrence whose surrounding
 * text fits the remembered context best. Undefined (the Thread is Outdated)
 * when the words are gone, or when every occurrence left has none of the
 * context, so a Comment never jumps to the same words elsewhere. An empty
 * prefix or suffix fits the start or end of the source.
 */
export function locate(source: string, anchor: TextAnchor): SourceRange | undefined {
  if (!anchor.quote) return;
  const context = anchor.prefix.length + anchor.suffix.length > 0;
  let best: { start: number; score: number } | undefined;
  for (let at = source.indexOf(anchor.quote); at >= 0; at = source.indexOf(anchor.quote, at + 1)) {
    const end = at + anchor.quote.length;
    const before = anchor.prefix
      ? sharedSuffix(source.slice(Math.max(0, at - anchor.prefix.length), at), anchor.prefix)
      : Number(at === 0);
    const after = anchor.suffix
      ? sharedPrefix(source.slice(end, end + anchor.suffix.length), anchor.suffix)
      : Number(end === source.length);
    const score = before + after;
    if (!best || score > best.score) best = { start: at, score };
  }
  if (!best || (context && best.score === 0)) return;
  return { start: best.start, end: best.start + anchor.quote.length };
}
