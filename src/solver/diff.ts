/**
 * Differences between two texts: the edit distance edit tasks are scored by,
 * and the character diff the live overlay draws.
 *
 * Texts are lines joined with "\n", so joining and splitting lines are
 * single-character edits like any other.
 */

/** Compares texts by content; the engine copies lines on every key. */
export function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

/** The text of `lines` as one string. */
export function flatText(lines: readonly string[]): string {
  return lines.join("\n");
}

/** How many characters `a` and `b` share at the start. */
export function commonPrefix(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

/** How many characters `a` and `b` share at the end, up to `max`. */
export function commonSuffix(a: string, b: string, max = Infinity): number {
  const n = Math.min(a.length, b.length, max);
  let i = 0;
  while (
    i < n &&
    a.charCodeAt(a.length - 1 - i) === b.charCodeAt(b.length - 1 - i)
  ) {
    i++;
  }
  return i;
}

/**
 * The Levenshtein distance between `a` and `b` (insertions, deletions and
 * substitutions of UTF-16 units). With `limit`, any distance above it comes
 * back as `limit + 1`.
 *
 * For each number of edits it keeps how far into `a` every diagonal can get
 * (Ukkonen's algorithm), so the work grows with the distance rather than
 * with the length of the texts. The solver compares texts that are a few
 * edits apart thousands of times for one task.
 */
export function editDistance(a: string, b: string, limit = Infinity): number {
  const pre = commonPrefix(a, b);
  const suf = commonSuffix(a, b, Math.min(a.length, b.length) - pre);
  const n = a.length - pre - suf;
  const m = b.length - pre - suf;
  if (Math.abs(n - m) > limit) return limit + 1;
  if (n === 0) return m;
  if (m === 0) return n;
  // The distance is never more than the longer text.
  const most = Math.min(Math.max(n, m), limit);
  // `reach[k + zero]` is how many characters of `a` the edits so far cover on
  // diagonal `k`, where `b` is `k` characters ahead.
  const zero = most + 1;
  let previous = new Int32Array(2 * most + 3).fill(-2);
  let current = new Int32Array(2 * most + 3).fill(-2);
  for (let edits = 0; edits <= most; edits++) {
    for (let k = Math.max(-edits, -n); k <= Math.min(edits, m); k++) {
      const at = k + zero;
      let i = 0;
      if (edits > 0) {
        const substitute = (previous[at] ?? -2) + 1;
        const insert = previous[at - 1] ?? -2;
        const remove = (previous[at + 1] ?? -2) + 1;
        i = substitute > insert ? substitute : insert;
        if (remove > i) i = remove;
        if (i > n) i = n;
        if (i > m - k) i = m - k;
      }
      while (
        i < n &&
        i + k < m &&
        a.charCodeAt(pre + i) === b.charCodeAt(pre + i + k)
      )
        i++;
      if (i === n && k === m - n) return edits;
      current[at] = i;
    }
    [previous, current] = [current, previous];
  }
  return limit + 1;
}

/** The edit distance between two buffers. */
export function linesDistance(
  a: readonly string[],
  b: readonly string[],
  limit = Infinity,
): number {
  return editDistance(flatText(a), flatText(b), limit);
}

/** A run of the diff: text both share, text to delete, or text to insert. */
export interface DiffPart {
  readonly kind: "same" | "delete" | "insert";
  readonly text: string;
}

/** Past this many cells the middle of a diff is shown as one replacement. */
const MAX_DIFF_CELLS = 4_000_000;

/**
 * A character diff from `a` to `b` with the fewest edits, where a
 * substitution is a deletion next to an insertion. Equal runs are merged,
 * and within a changed run the deletions come first, then the insertions.
 */
export function diffText(a: string, b: string): DiffPart[] {
  let pre = commonPrefix(a, b);
  // Never split a surrogate pair.
  if (pre > 0 && isHighSurrogate(a.charCodeAt(pre - 1))) pre--;
  let suf = commonSuffix(a, b, Math.min(a.length, b.length) - pre);
  if (suf > 0 && isLowSurrogate(a.charCodeAt(a.length - suf))) suf--;
  const s = Array.from(a.slice(pre, a.length - suf));
  const t = Array.from(b.slice(pre, b.length - suf));
  const parts: DiffPart[] = [];
  // Insertions wait here until the changed run ends.
  let inserted = "";
  const push = (kind: DiffPart["kind"], text: string) => {
    if (text === "") return;
    if (kind === "insert") {
      inserted += text;
      return;
    }
    if (kind === "same" && inserted !== "") {
      parts.push({ kind: "insert", text: inserted });
      inserted = "";
    }
    const last = parts[parts.length - 1];
    if (last?.kind === kind) {
      parts[parts.length - 1] = { kind, text: last.text + text };
    } else {
      parts.push({ kind, text });
    }
  };
  push("same", a.slice(0, pre));
  if ((s.length + 1) * (t.length + 1) > MAX_DIFF_CELLS) {
    push("delete", s.join(""));
    push("insert", t.join(""));
  } else {
    for (const part of middleDiff(s, t)) push(part.kind, part.text);
  }
  push("same", a.slice(a.length - suf));
  if (inserted !== "") parts.push({ kind: "insert", text: inserted });
  return parts;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** The diff of two texts, as characters, with nothing in common at the ends. */
function middleDiff(s: readonly string[], t: readonly string[]): DiffPart[] {
  const n = s.length;
  const m = t.length;
  const width = m + 1;
  // dist[i * width + j]: edits between s[i..] and t[j..].
  const dist = new Uint32Array((n + 1) * width);
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      const at = i * width + j;
      if (i === n) dist[at] = m - j;
      else if (j === m) dist[at] = n - i;
      else if (s[i] === t[j]) {
        dist[at] = dist[at + width + 1] ?? 0;
      } else {
        dist[at] =
          1 +
          Math.min(
            dist[at + width] ?? 0,
            dist[at + 1] ?? 0,
            dist[at + width + 1] ?? 0,
          );
      }
    }
  }
  const parts: DiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    const at = i * width + j;
    const here = dist[at] ?? 0;
    if (i < n && j < m && s[i] === t[j]) {
      parts.push({ kind: "same", text: s[i] ?? "" });
      i++;
      j++;
    } else if (i < n && j < m && here === 1 + (dist[at + width + 1] ?? 0)) {
      parts.push({ kind: "delete", text: s[i] ?? "" });
      parts.push({ kind: "insert", text: t[j] ?? "" });
      i++;
      j++;
    } else if (i < n && here === 1 + (dist[at + width] ?? 0)) {
      parts.push({ kind: "delete", text: s[i] ?? "" });
      i++;
    } else {
      parts.push({ kind: "insert", text: t[j] ?? "" });
      j++;
    }
  }
  return parts;
}

/** One place two texts differ: `a[aStart, aEnd)` becomes `b[bStart, bEnd)`. */
export interface Hunk {
  readonly aStart: number;
  readonly aEnd: number;
  readonly bStart: number;
  readonly bEnd: number;
}

/**
 * The separate places `a` differs from `b` at: runs of the diff that are
 * not shared. With `joinSingle`, a single shared character does not split a
 * run.
 */
export function hunks(a: string, b: string, joinSingle = true): Hunk[] {
  const out: Hunk[] = [];
  let ai = 0;
  let bi = 0;
  let open: { aStart: number; bStart: number } | null = null;
  // Where the open hunk ends, before any single shared character.
  let aEnd = 0;
  let bEnd = 0;
  const close = () => {
    if (open) out.push({ ...open, aEnd, bEnd });
    open = null;
  };
  for (const part of diffText(a, b)) {
    const length = part.text.length;
    if (part.kind === "same") {
      if (length > 1 || !joinSingle) close();
      ai += length;
      bi += length;
      continue;
    }
    open ??= { aStart: ai, bStart: bi };
    if (part.kind === "delete") ai += length;
    else bi += length;
    aEnd = ai;
    bEnd = bi;
  }
  close();
  return out;
}

/** How many times `part` occurs in `text`, overlapping ones included. */
export function occurrences(text: string, part: string): number {
  if (part === "") return 0;
  let count = 0;
  for (
    let at = text.indexOf(part);
    at !== -1;
    at = text.indexOf(part, at + 1)
  ) {
    count++;
  }
  return count;
}
