// A line difference between two versions of a text, grouped into hunks with a
// little context, as a reviewer reads it in a pull request. Myers' O(ND)
// algorithm, so a small Revision of a long Artifact stays cheap.

export type DiffLine =
  | { kind: "same"; text: string; old: number; new: number }
  | { kind: "del"; text: string; old: number }
  | { kind: "add"; text: string; new: number };

/** A run of changed lines with up to `context` unchanged lines on each side. Line numbers start at 1. */
export type DiffHunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: DiffLine[] };

const split = (text: string, matchEndings: boolean) =>
  text === "" ? [] : (matchEndings ? text.replace(/\n$/, "") : text).split("\n");

/** Every line of both versions in order, each marked same, deleted or added. */
export function diffLines(before: string, after: string): DiffLine[] {
  const matchEndings = !before || !after || before.endsWith("\n") === after.endsWith("\n");
  const a = split(before, matchEndings);
  const b = split(after, matchEndings);
  // Trim the common start and end: most Revisions touch a small part.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) endA--, endB--;

  const lines: DiffLine[] = [];
  for (let i = 0; i < start; i++) lines.push({ kind: "same", text: a[i], old: i + 1, new: i + 1 });
  for (const [op, i, j] of myers(a.slice(start, endA), b.slice(start, endB))) {
    if (op === "same") lines.push({ kind: "same", text: a[start + i], old: start + i + 1, new: start + j + 1 });
    else if (op === "del") lines.push({ kind: "del", text: a[start + i], old: start + i + 1 });
    else lines.push({ kind: "add", text: b[start + j], new: start + j + 1 });
  }
  for (let i = endA, j = endB; i < a.length; i++, j++) lines.push({ kind: "same", text: a[i], old: i + 1, new: j + 1 });
  return lines;
}

type Edit = ["same" | "del" | "add", number, number];

/** The edit script from a to b: [op, index in a, index in b]. Deletions come before additions in a changed run. */
function myers(a: string[], b: string[]): Edit[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = max === 0;
  for (let d = 0; d <= max && !found; d++) {
    // Bound the saved frontiers for wholesale rewrites. The common start
    // and end are already trimmed, so show the remainder as a replacement.
    if ((d + 1) * v.byteLength > 16 * 1024 * 1024) {
      return a.map((_, i): Edit => ["del", i, 0])
        .concat(b.map((_, j): Edit => ["add", n, j]));
    }
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) x++, y++;
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  // Walk back through the saved frontiers to recover the path.
  const script: Edit[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const frontier = trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && frontier[offset + k - 1] < frontier[offset + k + 1]);
    const prevK = down ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : frontier[offset + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) script.push(["same", --x, --y]);
    if (d === 0) break;
    if (down) script.push(["add", x, --y]);
    else script.push(["del", --x, y]);
  }
  script.reverse();
  // Within each changed run, show the deleted lines before the added ones.
  const ordered: typeof script = [];
  for (let i = 0; i < script.length; ) {
    if (script[i][0] === "same") {
      ordered.push(script[i++]);
      continue;
    }
    const run: typeof script = [];
    while (i < script.length && script[i][0] !== "same") run.push(script[i++]);
    ordered.push(...run.filter((s) => s[0] === "del"), ...run.filter((s) => s[0] === "add"));
  }
  return ordered;
}

/** The changed parts of a difference, each with up to `context` unchanged lines around it. */
export function diffHunks(before: string, after: string, context = 3): DiffHunk[] {
  const lines = diffLines(before, after);
  // The span of lines each change shows, merged where they touch or overlap.
  const spans: [number, number][] = [];
  lines.forEach((line, index) => {
    if (line.kind === "same") return;
    const from = Math.max(0, index - context);
    const to = Math.min(lines.length, index + context + 1);
    const last = spans[spans.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else spans.push([from, to]);
  });
  return spans.map(([from, to]) => {
    const shown = lines.slice(from, to);
    const olds = shown.filter((l) => l.kind !== "add") as { old: number }[];
    const news = shown.filter((l) => l.kind !== "del") as { new: number }[];
    // An empty side starts after the last line before the hunk, as unified diffs number it.
    const before = lines.slice(0, from);
    const oldBefore = before.filter((l) => l.kind !== "add").length;
    const newBefore = before.filter((l) => l.kind !== "del").length;
    return {
      oldStart: olds.length ? olds[0].old : oldBefore,
      oldLines: olds.length,
      newStart: news.length ? news[0].new : newBefore,
      newLines: news.length,
      lines: shown,
    };
  });
}
