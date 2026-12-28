/**
 * Which surrounds could turn one text into another, for the edit solver.
 *
 * A surround only adds and removes the characters of its delimiters, so
 * counting how often each character is in both texts leaves a few keys to
 * try. For one that adds, comparing the texts also gives the two places
 * where its delimiters go, and so the text it has to be made around.
 */
import type { Key } from "@/vim";

/** A surround that could make a change, without what it works on. */
export interface SurroundEdit {
  readonly op: "ys" | "ds" | "cs";
  /** The keys typed after the command and, for `ys`, its motion. */
  readonly keys: readonly Key[];
  /** How many times it has to be made. */
  readonly times: number;
  /** The delimiters `ys` adds. */
  readonly left: string;
  readonly right: string;
}

/** Delimiters a key adds or removes. */
interface Delimiter {
  readonly key: Key;
  readonly left: string;
  readonly right: string;
  /** A bracket that adds or takes blanks inside. */
  readonly open?: true;
}

const BRACKETS: readonly Delimiter[] = ["()", "{}", "[]", "<>"].flatMap(
  ([left = "", right = ""]): Delimiter[] => [
    { key: right, left, right },
    { key: left, left, right, open: true },
  ],
);

type Counts = ReadonlyMap<string, number>;

/** Adds how often each character is in `text`, `by` times, to `counts`. */
function tally(counts: Map<string, number>, text: string, by: number): void {
  for (const ch of text) {
    const count = (counts.get(ch) ?? 0) + by;
    if (count === 0) counts.delete(ch);
    else counts.set(ch, count);
  }
}

/** How many more of each character `after` has than `before`. */
function difference(before: string, after: string): Map<string, number> {
  const counts = new Map<string, number>();
  tally(counts, after, 1);
  tally(counts, before, -1);
  return counts;
}

/**
 * How many times over `change` makes up `total`, or 0 when it does not.
 * Blanks are left out of both.
 */
function timesOver(total: Counts, change: Counts): number {
  if (total.size !== change.size) return 0;
  let times: number | null = null;
  for (const [ch, count] of change) {
    const n = (total.get(ch) ?? 0) / count;
    if (!Number.isInteger(n) || n < 1 || (times !== null && n !== times))
      return 0;
    times = n;
  }
  return times ?? 1;
}

/** The names `pattern` finds in `text`. */
function names(text: string, pattern: RegExp): Set<string> {
  return new Set([...text.matchAll(pattern)].map((m) => m[1] ?? ""));
}

const TAGS = /<\/([A-Za-z][\w-]*)>/g;
const FUNCTIONS = /([A-Za-z0-9_]+)\(/g;
/** The most tags or calls renamed by one command. */
const MAX_RENAMES = 3;

/** The surrounds that could be all of the change from `text` to `target`. */
export function surroundEdits(text: string, target: string): SurroundEdit[] {
  const total = difference(text, target);
  const blanks = total.get(" ") ?? 0;
  total.delete(" ");
  if (total.has("\n")) return [];
  const out: SurroundEdit[] = [];
  const consider = (
    op: SurroundEdit["op"],
    keys: readonly Key[],
    removed: string,
    added: string,
    sides: readonly [string, string] = ["", ""],
  ): void => {
    const change = difference(removed, added);
    change.delete(" ");
    const times = timesOver(total, change);
    if (times === 0) return;
    const [left, right] = sides;
    out.push({ op, keys, times, left, right });
  };

  // Brackets, quotes and any other character put on both sides.
  const same = [...total]
    .filter(([ch]) => !/[\w\s()[\]{}<>]/.test(ch))
    .map(([ch]): Delimiter => ({ key: ch, left: ch, right: ch }));
  const pairs = [...BRACKETS, ...same];
  const enter = (letter: Key, name: string): Key[] => [
    letter,
    ...Array.from(name),
    "<CR>",
  ];
  const tags = names(target, TAGS);
  const functions = names(target, FUNCTIONS);

  /** What adding each surround takes, with whether it adds blanks. */
  const adding = [
    ...pairs.map((p) => ({
      keys: [p.key],
      left: p.open ? `${p.left} ` : p.left,
      right: p.open ? ` ${p.right}` : p.right,
      pair: p,
    })),
    ...[...tags].map((name) => ({
      keys: enter("t", name),
      left: `<${name}>`,
      right: `</${name}>`,
      pair: null,
    })),
    ...[...functions].map((name) => ({
      keys: enter("f", name),
      left: `${name}(`,
      right: ")",
      pair: null,
    })),
  ];
  for (const { keys, left, right, pair } of adding) {
    if (blanks > 0 === (pair?.open ?? false))
      consider("ys", keys, "", left + right, [left, right]);
  }
  for (const p of pairs) {
    if (blanks < 0 === (p.open ?? false))
      consider("ds", [p.key], p.left + p.right, "");
  }
  // Several tags or calls to take out can have different names.
  const only = [...total.values()].every((count) => count < 0);
  const gone = (ch: string) => -(total.get(ch) ?? 0);
  const some = (op: "ds" | "cs", keys: readonly Key[], times: number) => {
    if (Number.isInteger(times) && times > 0)
      out.push({ op, keys, times, left: "", right: "" });
  };
  if (only && gone("<") === gone(">") && gone("/") >= gone("<") / 2)
    some("ds", ["t"], gone("<") / 2);
  if (only && gone("(") === gone(")")) some("ds", ["f"], gone("("));

  for (const old of pairs) {
    // An opening bracket is only of use for the blanks it takes along.
    if (old.open && blanks >= 0) continue;
    for (const { keys, left, right, pair } of adding) {
      if (pair?.open && (old.open || blanks <= 0)) continue;
      if (pair && pair.left === old.left && pair.open === old.open) continue;
      consider("cs", [old.key, ...keys], old.left + old.right, left + right);
    }
  }
  // The old names are gone as often as the new one is there.
  const renames = (key: Key, others: ReadonlySet<string>, uses: number) => {
    for (const other of others) {
      for (let times = 1; times <= MAX_RENAMES; times++) {
        const removed = new Map(total);
        tally(removed, other, -uses * times);
        const letters = [...removed].every(
          ([ch, count]) => count < 0 && !/[\s(){}<>]/.test(ch),
        );
        if (letters) some("cs", [key, ...enter(key, other).slice(1)], times);
      }
    }
  };
  renames("t", tags, 2);
  renames("f", functions, 1);
  return out;
}

/** The text a surround goes around, as offsets `[from, to)`. */
export interface Around {
  readonly from: number;
  readonly to: number;
}

/**
 * The places that putting `left` and `right` around, once, turns `text` into
 * `target`. `pre` and `end` are where the texts start and stop differing.
 */
export function placesAround(
  text: string,
  target: string,
  left: string,
  right: string,
  pre: number,
  end: number,
): Around[] {
  const out: Around[] = [];
  // Characters next to a delimiter may be the same as those in it.
  for (let from = Math.max(0, pre - left.length); from <= pre; from++) {
    if (!target.startsWith(left, from)) continue;
    const last = Math.min(text.length, end + right.length);
    for (let to = Math.max(from, end); to <= last; to++) {
      const inside = text.slice(from, to);
      const made = left + inside + right + text.slice(to);
      if (target.length === from + made.length && target.endsWith(made))
        out.push({ from, to });
    }
  }
  return out;
}
