// Splitting a long text for Synthesis, and SRT for its subtitles
// (skills/boring-video/minimax-tts/references/long-narration.md).

const CLOSERS = new Set(["\"", "'", "”", "’", "」", "』", "）", ")", "]"]);
const WIDE_ENDS = new Set(["。", "！", "？", "；", "…"]);
const NARROW_ENDS = new Set([".", "!", "?", ";"]);

/** Positions where a sentence ends (after any closing quotes or brackets). */
export function sentenceEnds(text: string): number[] {
  const ends: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const wide = WIDE_ENDS.has(c);
    if (!wide && !NARROW_ENDS.has(c)) continue;
    let end = i + 1;
    while (end < text.length && (CLOSERS.has(text[end]) || WIDE_ENDS.has(text[end]) || NARROW_ENDS.has(text[end])))
      end++;
    // "3.14" or "e.g.x" is not a sentence end; Latin punctuation needs a space after it.
    if (wide || end === text.length || /\s/.test(text[end])) ends.push(end);
    i = end - 1;
  }
  return ends;
}

/** Positions where a paragraph ends: before a blank line. */
function paragraphEnds(text: string): number[] {
  return [...text.matchAll(/\n[ \t]*\n/g)].map((m) => m.index!);
}

/**
 * Split text into parts of at most `max` characters, each trimmed, preferring
 * a paragraph end, then a sentence end, then a comma or space, and cutting
 * mid-word only when nothing else fits.
 */
export function splitText(text: string, max: number): string[] {
  const paragraphs = paragraphEnds(text);
  const sentences = sentenceEnds(text);
  const parts: string[] = [];
  let start = 0;
  while (start < text.length) {
    while (start < text.length && /\s/.test(text[start])) start++;
    if (start >= text.length) break;
    const rest = text.slice(start).trimEnd();
    if (rest.length <= max) {
      parts.push(rest);
      break;
    }
    const limit = start + max;
    const within = (positions: number[]) => positions.filter((p) => p > start && p <= limit).at(-1);
    let cut = within(paragraphs);
    // A paragraph end in the first half would leave a needlessly short part.
    if (cut === undefined || cut - start < max / 2) cut = within(sentences) ?? cut;
    if (cut === undefined) {
      const soft = text.slice(start, limit).search(/[,，、:：\s][^,，、:：\s]*$/);
      cut = soft > 0 ? start + soft + 1 : limit;
    }
    parts.push(text.slice(start, cut).trim());
    start = cut;
  }
  return parts.filter(Boolean);
}

export type Cue = { start: number; end: number; text: string };

function timestamp(ms: number) {
  const total = Math.round(ms);
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(Math.floor(total / 3600000))}:${pad(Math.floor(total / 60000) % 60)}:${pad(Math.floor(total / 1000) % 60)},${pad(total % 1000, 3)}`;
}

/** SRT for cues in milliseconds, numbered from 1, as record-narration's `srt()` writes it. */
export function toSrt(cues: Cue[]): string {
  return cues.map((cue, i) => `${i + 1}\n${timestamp(cue.start)} --> ${timestamp(cue.end)}\n${cue.text.trim()}\n`).join("\n");
}

/** Whether a text is at most one sentence: an Audition, not a Narration. */
export function isOneSentence(text: string, max: number): boolean {
  const trimmed = text.trim();
  return (
    !!trimmed &&
    trimmed.length <= max &&
    !/\n[ \t]*\n/.test(trimmed) &&
    sentenceEnds(trimmed).every((end) => end >= trimmed.length)
  );
}
