/**
 * How the text on screen differs from an edit task's target: which lines and
 * cells go, and what comes where. The editor draws it over the text, so the
 * change to make is visible as it happens.
 *
 * Lines are compared first, so a line that comes, goes or moves is shown
 * whole. Only a line that turns into another is compared by character.
 */
import {
  commonPrefix,
  commonSuffix,
  diffText,
  editDistance,
  flatText,
  sameLines,
  type DiffPart,
} from "@/solver/diff";

/** The differences on one line of the current text. */
export interface LineDiff {
  /** The whole line goes, with its line break. */
  readonly removed: boolean;
  /** Columns of characters the target does not have. */
  readonly deleted: ReadonlySet<number>;
  /**
   * Text the target has that the line lacks, by the column it goes before;
   * the line's length for its end.
   */
  readonly inserts: ReadonlyMap<number, string>;
  /** Whether the line break after the line goes, joining the next line. */
  readonly joinsNext: boolean;
}

/** The differences between two texts. */
export interface TextDiff {
  /** The lines that go or change. */
  readonly lines: ReadonlyMap<number, LineDiff>;
  /**
   * New lines, by the line of the current text they come before; the number
   * of lines for its end.
   */
  readonly added: ReadonlyMap<number, readonly string[]>;
}

/** Shown for a line break to remove, where two lines join. */
export const BREAK = "↵";

/** Lines `from` to `to` of a text, the last one left out. */
interface Range {
  readonly from: number;
  readonly to: number;
}

/** What becomes of a line: a line of each text, or of one of them. */
interface Step {
  readonly line: number | null;
  readonly target: number | null;
}

/** A step, with how the line turns into the other. */
interface LineStep extends Step {
  readonly parts: readonly DiffPart[];
}

/** A whole line that goes. */
const WHOLE: LineDiff = {
  removed: true,
  deleted: new Set(),
  inserts: new Map(),
  joinsNext: false,
};

class DiffBuilder {
  readonly lines = new Map<number, LineDiff>();
  readonly added = new Map<number, string[]>();
  /** How much text goes and comes. */
  size = 0;

  constructor(private readonly text: readonly string[]) {}

  remove(line: number): void {
    this.size += (this.text[line] ?? "").length + 1;
    this.lines.set(line, WHOLE);
  }

  add(before: number, text: string): void {
    this.size += text.length + 1;
    this.added.set(before, [...(this.added.get(before) ?? []), text]);
  }

  /** Marks changes by character, in text that starts at `line`. */
  change(line: number, parts: readonly DiffPart[]): void {
    let deleted = new Set<number>();
    let inserts = new Map<number, string>();
    let col = 0;
    let size = 0;
    const close = (joinsNext: boolean) => {
      if (joinsNext && size === deleted.size && inserts.size === 0)
        this.lines.set(line, WHOLE);
      else if (deleted.size > 0 || inserts.size > 0 || joinsNext)
        this.lines.set(line, { removed: false, deleted, inserts, joinsNext });
      deleted = new Set();
      inserts = new Map();
      col = 0;
      size = 0;
      line++;
    };
    for (const part of parts) {
      if (part.kind !== "same") this.size += part.text.length;
      if (part.kind === "insert") {
        inserts.set(col, (inserts.get(col) ?? "") + part.text);
        continue;
      }
      for (const ch of part.text) {
        if (ch === "\n") {
          close(part.kind === "delete");
          continue;
        }
        if (part.kind === "delete") deleted.add(col);
        size++;
        col += ch.length;
      }
    }
    close(false);
  }
}

/**
 * The differences from `lines` to `target`. When lines trade places, those in
 * `region` go, however many lines they move past.
 */
export function textDiff(
  lines: readonly string[],
  target: readonly string[],
  region: ReadonlySet<number> = new Set(),
): TextDiff {
  const moved = movedLines(lines, target, region);
  if (moved) return compare(lines, target, moved);
  const first = compare(lines, target, sharedLines(lines, target, region));
  // Copied lines match in several places. The later ones are only better when
  // they leave less to change.
  const last = compare(lines, target, sharedLines(lines, target, region, true));
  const shared = last.size < first.size ? last : first;
  // An indent can make a line equal to its neighbor, though neither moves.
  const placed = compareInPlace(lines, target, region);
  return placed && placed.size < shared.size ? placed : shared;
}

/**
 * The lines that stay when those in `region` move elsewhere as one, or null
 * when that does not make the target.
 */
function movedLines(
  lines: readonly string[],
  target: readonly string[],
  region: ReadonlySet<number>,
): SharedLine[] | null {
  if (lines.length !== target.length || sameLines(lines, target)) return null;
  const moved = lines.filter((_, line) => region.has(line));
  const rest = [...lines.keys()].filter((line) => !region.has(line));
  for (let at = 0; at <= rest.length; at++) {
    const shared = rest.map((line, i) => ({
      line,
      target: i < at ? i : i + moved.length,
    }));
    if (
      moved.every((text, i) => text === target[at + i]) &&
      shared.every((same) => lines[same.line] === target[same.target])
    )
      return shared;
  }
  return null;
}

/**
 * The differences when each line turns into the one with its number, as those
 * in `region` do unless lines trade places, or null when some line does not.
 */
function compareInPlace(
  lines: readonly string[],
  target: readonly string[],
  region: ReadonlySet<number>,
): DiffBuilder | null {
  if (lines.length !== target.length) return null;
  const changes = lines
    .map((from, line) => ({ line, from, to: target[line] ?? "" }))
    .filter(({ from, to }) => from !== to);
  const stays = changes.every(
    ({ line, from, to }) => region.has(line) || sameLine(from, to),
  );
  if (!stays) return null;
  if (tradePlaces(changes)) return null;
  const out = new DiffBuilder(lines);
  for (const { line, from, to } of changes)
    out.change(line, lineParts(from, to));
  return out;
}

/** Whether some of the changed lines only swap their texts. */
function tradePlaces(
  changes: readonly { readonly from: string; readonly to: string }[],
): boolean {
  const from = new Set(changes.map((change) => change.from));
  const to = new Set(changes.map((change) => change.to));
  const rest = changes.filter((c) => to.has(c.from) && from.has(c.to));
  if (rest.length === changes.length) return rest.length > 0;
  return tradePlaces(rest);
}

/** The differences between two texts around the lines they share. */
function compare(
  lines: readonly string[],
  target: readonly string[],
  shared: readonly SharedLine[],
): DiffBuilder {
  const out = new DiffBuilder(lines);
  let line = 0;
  let to = 0;
  const end = { line: lines.length, target: target.length };
  for (const next of [...shared, end]) {
    changeLines(
      lines,
      target,
      { from: line, to: next.line },
      { from: to, to: next.target },
      out,
    );
    line = next.line + 1;
    to = next.target + 1;
  }
  return out;
}

/** A line both texts have, by its number in each. */
interface SharedLine {
  readonly line: number;
  readonly target: number;
}

/**
 * The lines both texts have in the same order: the most outside `region`, and
 * then the most in it.
 * Between equal choices the current text's lines go before others come, and
 * the first lines that match are shared, or the last ones when `late`.
 */
function sharedLines(
  lines: readonly string[],
  target: readonly string[],
  region: ReadonlySet<number>,
  late = false,
): SharedLine[] {
  const n = lines.length;
  const m = target.length;
  const width = m + 1;
  // Sharing one more line outside the region outweighs sharing all of it.
  const worth = (i: number) => (region.has(i) ? 1 : n + 1);
  // best[i * width + j]: the worth of sharing between lines[i..], target[j..].
  const best = new Float64Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const at = i * width + j;
      const both =
        lines[i] === target[j] ? worth(i) + (best[at + width + 1] ?? 0) : 0;
      best[at] = Math.max(both, best[at + width] ?? 0, best[at + 1] ?? 0);
    }
  }
  const shared: SharedLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const at = i * width + j;
    const here = best[at] ?? 0;
    const skips = here === best[at + width] || here === (best[at + 1] ?? 0);
    const matches =
      lines[i] === target[j] && here === worth(i) + (best[at + width + 1] ?? 0);
    if (matches && !(late && skips)) shared.push({ line: i++, target: j++ });
    else if (here === best[at + width]) i++;
    else j++;
  }
  return shared;
}

/** Marks how the lines `from` turn into the target's lines `to`. */
function changeLines(
  lines: readonly string[],
  target: readonly string[],
  from: Range,
  to: Range,
  out: DiffBuilder,
): void {
  const old = lines.slice(from.from, from.to);
  const now = target.slice(to.from, to.to);
  const steps: LineStep[] = pairLines(old, now).map((step) => ({
    ...step,
    parts:
      step.line === null || step.target === null
        ? []
        : lineParts(old[step.line] ?? "", now[step.target] ?? ""),
  }));
  const [before, after] = [flatText(old), flatText(now)];
  if (old.length > now.length && after.trim() !== "") {
    const parts = readable(diffText(before, after));
    const breaks = parts.some(
      (p) => p.kind === "insert" && p.text.includes("\n"),
    );
    const whole = steps.reduce(
      (size, { line, target: t, parts: own }) =>
        size +
        (line === null || t === null
          ? (old[line ?? -1] ?? now[t ?? -1] ?? "").length + 1
          : changed(own)),
      0,
    );
    const size = changed(parts);
    // Text typed over several lines leaves none of them, whatever it shares
    // with them.
    const typed =
      !keepsWord(before, after) ||
      (typedAcross(before, after, parts) &&
        (size < whole || (size === whole && changesAtEdge(steps))));
    if (typed) {
      const total = out.size + size;
      for (let line = from.from; line < from.to; line++) out.remove(line);
      for (const text of now) out.add(from.to, text);
      out.size = total;
      return;
    }
    // Lines that join, or that lose text across their ends, are not whole
    // lines that go.
    if (!breaks && size < whole) {
      out.change(from.from, parts);
      return;
    }
  }
  let next = from.from;
  for (const { line, target: t, parts } of steps) {
    if (line === null) out.add(next, now[t ?? 0] ?? "");
    else if (t === null) out.remove(next++);
    else out.change(next++, parts);
  }
}

/**
 * Whether a diff types text in place of text that spans several lines, rather
 * than only joining them or taking text out.
 */
function typedAcross(
  old: string,
  now: string,
  parts: readonly DiffPart[],
): boolean {
  const start = commonPrefix(old, now);
  const most = Math.min(old.length, now.length) - start;
  const end = commonSuffix(old, now, most);
  if (now.slice(start, now.length - end).trim() === "") return false;
  return parts.some((part, i) => {
    if (part.kind !== "delete" || !part.text.includes("\n")) return false;
    const next = parts[i + 1];
    return solid(part.text) !== solid(next?.kind === "insert" ? next.text : "");
  });
}

/** Whether a line changes right where a line that goes meets it. */
function changesAtEdge(steps: readonly LineStep[]): boolean {
  return steps.some(({ line, target, parts }, i) => {
    if (line === null || target === null) return false;
    const solids = parts.filter((p) => p.text.trim() !== "");
    const changes = (part: DiffPart | undefined) =>
      part !== undefined && part.kind !== "same";
    return (
      (steps[i - 1]?.target === null && changes(solids[0])) ||
      (steps[i + 1]?.target === null && changes(solids.at(-1)))
    );
  });
}

/** A text without its blanks. */
function solid(text: string): string {
  return text.replace(/\s/g, "");
}

/** Whether a text can come from another one: not if it is a new word alone. */
function keepsWord(old: string, now: string): boolean {
  const kept = now.trim();
  return /\W/.test(kept) || old.split(/\W+/).includes(kept);
}

/** How one line turns into another. */
function lineParts(a: string, b: string): DiffPart[] {
  const parts = readable(diffText(a, b));
  const at = b.indexOf(a);
  if (a.trim() === "" || at < 0 || parts.every((p) => p.kind !== "delete"))
    return parts;
  // All of the line stays, however short, with text around it.
  return [
    { kind: "insert", text: b.slice(0, at) },
    { kind: "same", text: a },
    { kind: "insert", text: b.slice(at + a.length) },
  ];
}

/** How much text a diff takes out and puts in. */
function changed(parts: readonly DiffPart[]): number {
  return parts.reduce(
    (size, p) => (p.kind === "same" ? size : size + p.text.length),
    0,
  );
}

/**
 * Which of the lines `now` each of `old` turns into, if any. Lines pair up
 * when they are alike, or when one of them has no text of its own yet.
 */
function pairLines(old: readonly string[], now: readonly string[]): Step[] {
  // The same change on each of some lines, or a line that is replaced.
  const alike = old.filter((text, i) => sameLine(text, now[i] ?? "")).length;
  if (
    old.length === now.length &&
    (old.length === 1 || 2 * alike >= old.length)
  )
    return old.map((_, i) => ({ line: i, target: i }));
  const n = old.length;
  const m = now.length;
  const width = m + 1;
  const pairs = new Float64Array(n * m);
  // cost[i * width + j]: of turning old[i..] into now[j..].
  const cost = new Float64Array((n + 1) * width);
  const alone = (text: string | undefined) => (text ?? "").length + 1;
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      const at = i * width + j;
      if (i === n && j === m) continue;
      let least = Infinity;
      if (i < n && j < m) {
        const pair = pairCost(old[i] ?? "", now[j] ?? "");
        pairs[i * m + j] = pair;
        least = pair + (cost[at + width + 1] ?? 0);
      }
      if (i < n)
        least = Math.min(least, alone(old[i]) + (cost[at + width] ?? 0));
      if (j < m) least = Math.min(least, alone(now[j]) + (cost[at + 1] ?? 0));
      cost[at] = least;
    }
  }
  const steps: Step[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    const at = i * width + j;
    const here = cost[at] ?? 0;
    if (
      i < n &&
      j < m &&
      here === (pairs[i * m + j] ?? 0) + (cost[at + width + 1] ?? 0)
    )
      steps.push({ line: i++, target: j++ });
    else if (i < n && here === alone(old[i]) + (cost[at + width] ?? 0))
      steps.push({ line: i++, target: null });
    else steps.push({ line: null, target: j++ });
  }
  return steps;
}

/** Fewer characters than this are found in most lines. */
const MIN_KEPT = 4;

/** How far two lines are from each other, or Infinity when not alike. */
function pairCost(a: string, b: string): number {
  const [x, y] = [a.trim(), b.trim()];
  if (x === "" || y === "") return Math.max(a.length, b.length);
  const most = Math.max(x.length, y.length) / 2;
  // Text put around a line leaves it as it was, unless it is a mere letter.
  const around = x.length >= MIN_KEPT && y.includes(x);
  if (!around && editDistance(x, y, most) > most) return Infinity;
  return editDistance(a, b);
}

/**
 * Whether a line can be the one with its number in the other text, however
 * much of it changes: only its case does, it only gains or loses text in one
 * place, or it keeps a word at one of its ends.
 */
function sameLine(a: string, b: string): boolean {
  if (pairCost(a, b) < Infinity) return true;
  const [x, y] = [a.trim(), b.trim()];
  if (x.toLowerCase() === y.toLowerCase()) return true;
  const shorter = Math.min(x.length, y.length);
  const start = commonPrefix(x, y);
  const end = commonSuffix(x, y, shorter - start);
  const keeps = (kept: number, word: RegExp) =>
    [x, y].some((text) => kept >= (word.exec(text)?.[0].length ?? Infinity));
  return (
    start + end === shorter || keeps(start, /^\W*\w+/) || keeps(end, /\w+\W*$/)
  );
}

interface Change {
  readonly deleted: string;
  readonly inserted: string;
}

type Run = { readonly same: string } | Change;

/**
 * Folds a short shared run between two changes into one change, the way a
 * person reads it: "wait" to "in" is one replacement, not a kept `i` here
 * and an `n` there. A run is short when neither change next to it is
 * shorter, as in diff-match-patch's semantic cleanup. Line breaks are never
 * folded.
 */
export function readable(parts: readonly DiffPart[]): DiffPart[] {
  const runs: Run[] = [];
  for (const part of parts) {
    const last = runs[runs.length - 1];
    if (part.kind === "same") {
      runs.push({ same: part.text });
    } else if (last && !("same" in last)) {
      runs[runs.length - 1] =
        part.kind === "delete"
          ? { ...last, deleted: last.deleted + part.text }
          : { ...last, inserted: last.inserted + part.text };
    } else {
      runs.push(
        part.kind === "delete"
          ? { deleted: part.text, inserted: "" }
          : { deleted: "", inserted: part.text },
      );
    }
  }
  const size = (run: Run | undefined): number =>
    !run || "same" in run
      ? 0
      : Math.max(run.deleted.length, run.inserted.length);
  for (let i = 1; i < runs.length - 1; i++) {
    const run = runs[i];
    const before = runs[i - 1];
    const after = runs[i + 1];
    if (!run || !before || !after || !("same" in run)) continue;
    if ("same" in before || "same" in after) continue;
    const text = run.same;
    if (text.includes("\n")) continue;
    if (text.length > size(before) || text.length > size(after)) continue;
    // Text between blanks or breaks that go stays put, as when lines join.
    if (blank(before) && blank(after)) continue;
    runs.splice(i - 1, 3, {
      deleted: before.deleted + text + after.deleted,
      inserted: before.inserted + text + after.inserted,
    });
    // The merged change may now swallow the run before it.
    i = Math.max(0, i - 3);
  }
  return settle(runs).flatMap((run): DiffPart[] =>
    "same" in run
      ? [{ kind: "same", text: run.same }]
      : [
          ...(run.deleted
            ? [{ kind: "delete" as const, text: run.deleted }]
            : []),
          ...(run.inserted
            ? [{ kind: "insert" as const, text: run.inserted }]
            : []),
        ],
  );
}

function blank({ deleted, inserted }: Change): boolean {
  return !/\S/.test(deleted + inserted);
}

/** The text of a change that only inserts or only deletes, or null. */
function pure(change: Change): string | null {
  if (change.deleted === "") return change.inserted;
  return change.inserted === "" ? change.deleted : null;
}

function samePure(a: Change, b: Change): boolean {
  return pure(a) !== null && pure(b) !== null && !a.deleted === !b.deleted;
}

/**
 * Puts each insertion or deletion where a person would. Next to text like its
 * own it can go in several places: `# ` in front of an indent is as well a
 * `#` there and a blank after it, or a ` #` one column earlier. It goes in
 * one piece, starting with its own text rather than a blank.
 */
function settle(runs: readonly Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    const same = out.at(-1);
    const change = out.at(-2);
    if (
      same &&
      change &&
      "same" in same &&
      !("same" in change) &&
      !("same" in run) &&
      samePure(change, run)
    ) {
      const text = pure(run) ?? "";
      if (!same.same.includes("\n") && same.same + text === text + same.same) {
        out[out.length - 2] = {
          deleted: change.deleted + run.deleted,
          inserted: change.inserted + run.inserted,
        };
        continue;
      }
    }
    out.push(run);
  }
  for (let i = 0; i < out.length; i++) {
    const run = out[i];
    const after = out[i + 1];
    if (!run || "same" in run || !after || !("same" in after)) continue;
    const text = pure(run);
    const blanks = /^ +(?=\S)/.exec(text ?? "")?.[0] ?? "";
    if (!text || blanks === "" || !after.same.startsWith(blanks)) continue;
    const moved = text.slice(blanks.length) + blanks;
    const before = out[i - 1];
    out[i] = run.deleted
      ? { deleted: moved, inserted: "" }
      : { deleted: "", inserted: moved };
    out[i + 1] = { same: after.same.slice(blanks.length) };
    if (before && "same" in before) {
      out[i - 1] = { same: before.same + blanks };
    } else {
      out.splice(i, 0, { same: blanks });
      i++;
    }
  }
  return out.filter((run) => !("same" in run) || run.same !== "");
}
