/**
 * Differences between two texts: the edit distance edit tasks are scored by,
 * and the character diff the live overlay draws.
 *
 * Texts are lines joined with "\n", so joining and splitting lines are
 * single-character edits like any other.
 */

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
 * back as `limit + 1`, which keeps the work to a band around the diagonal.
 */
export function editDistance(a: string, b: string, limit = Infinity): number {
  const pre = commonPrefix(a, b);
  const suf = commonSuffix(a, b, Math.min(a.length, b.length) - pre);
  const s = a.slice(pre, a.length - suf);
  const t = b.slice(pre, b.length - suf);
  const n = s.length;
  const m = t.length;
  if (Math.abs(n - m) > limit) return limit + 1;
  if (n === 0) return m;
  if (m === 0) return n;
  const band = Math.min(Math.max(n, m), limit);
  const over = band + 1;
  let previous = new Array<number>(m + 1);
  let current = new Array<number>(m + 1);
  for (let j = 0; j <= m; j++) previous[j] = j <= band ? j : over;
  for (let i = 1; i <= n; i++) {
    const from = Math.max(1, i - band);
    const to = Math.min(m, i + band);
    current.fill(over);
    current[0] = i <= band ? i : over;
    let rowMin = current[0] ?? over;
    const ch = s.charCodeAt(i - 1);
    for (let j = from; j <= to; j++) {
      const substitute =
        (previous[j - 1] ?? over) + (ch === t.charCodeAt(j - 1) ? 0 : 1);
      const remove = (previous[j] ?? over) + 1;
      const insert = (current[j - 1] ?? over) + 1;
      const best = Math.min(substitute, remove, insert, over);
      current[j] = best;
      if (best < rowMin) rowMin = best;
    }
    if (rowMin > band) return limit + 1;
    [previous, current] = [current, previous];
  }
  const result = previous[m] ?? over;
  return result > limit ? limit + 1 : result;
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
