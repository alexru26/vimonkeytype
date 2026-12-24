/**
 * Macro tasks: the same change on each of a few lines in a row, made by
 * recording it once and running it on the rest (`qq...jq3@q`). The change
 * is two or three edits, so `.` alone cannot repeat it.
 *
 * The hint is built, not searched: the edit solver plans a few edits, not a
 * change made over and over. A task is only made when the macro beats both
 * making the change line by line, with `.` repeating one edit of each, and
 * making each edit on every line before the next, with a count or `.`. So
 * the macro is the way to practice.
 */
import type { Snippet } from "@/content/corpus";
import type { GroupId } from "@/skills/catalog";
import { moveStep, type EditSolver, type PlanStep } from "@/solver/edit";
import { sameLines } from "@/solver/diff";
import { bestByPosition, placedCursor, planTo } from "@/solver/movement";
import {
  createState,
  step,
  type EditorState,
  type Key,
  type NormalCommand,
  type Position,
} from "@/vim";
import type { EditCandidate } from "./edit";
import { typedText } from "./edit";
import { MAX_KEYS } from "./movement";
import { pick, pickWeighted, shuffle, type Random } from "./random";

/** The longest macro task. */
export const MAX_MACRO_KEYS = 24;
/** The register macros are recorded into. */
const REGISTER = "q";
const TRIES = 8;

/** How many lines a macro task changes: mostly a few. */
const LINE_WEIGHTS = new Map<number, number>([
  [3, 8],
  [4, 6],
  [5, 4],
  [6, 3],
  [8, 2],
  [10, 1],
  [12, 1],
  [15, 1],
]);

/** One edit of the change, made the same way on any line. */
interface LineEdit {
  /** The commands it uses, all of which must be selected. */
  readonly needs: readonly NormalCommand[];
  readonly group: GroupId;
  readonly keys: (typed: () => Key[]) => Key[];
  /** A count makes the edit on that many lines at once. */
  readonly counted?: true;
}

/**
 * Edits that start from the line itself rather than the cursor, so the
 * change does the same on every line.
 */
const LINE_EDITS: readonly LineEdit[] = [
  {
    needs: ["I"],
    group: "insert-append",
    keys: (typed) => ["I", ...typed(), "<Esc>"],
  },
  {
    needs: ["A"],
    group: "insert-append",
    keys: (typed) => ["A", ...typed(), "<Esc>"],
  },
  { needs: ["^", "x"], group: "single-chars", keys: () => ["^", "x"] },
  { needs: ["$", "x"], group: "single-chars", keys: () => ["$", "x"] },
  { needs: ["^", "~"], group: "single-chars", keys: () => ["^", "~"] },
  {
    needs: ["^", "d", "w"],
    group: "delete-operator",
    keys: () => ["^", "d", "w"],
  },
  {
    needs: ["$", "D", "b"],
    group: "delete-operator",
    keys: () => ["$", "b", "D"],
  },
  {
    needs: ["^", "c", "w"],
    group: "change-operator",
    keys: (typed) => ["^", "c", "w", ...typed(), "<Esc>"],
  },
  {
    needs: ["^", "gU", "w"],
    group: "case-operators",
    keys: () => ["^", "g", "U", "w"],
  },
  {
    needs: ["^", "g~", "w"],
    group: "case-operators",
    keys: () => ["^", "g", "~", "w"],
  },
  { needs: [">"], group: "indent", keys: () => [">", ">"], counted: true },
  {
    needs: ["gc"],
    group: "commenting",
    keys: () => ["g", "c", "c"],
    counted: true,
  },
];

function typeKeys(state: EditorState, keys: readonly Key[]): EditorState {
  return keys.reduce((s, key) => step(s, key).state, state);
}

function keyCount(steps: readonly PlanStep[]): number {
  return steps.reduce((n, s) => n + s.keys.length, 0);
}

function counted(count: number, keys: readonly Key[]): Key[] {
  return [...(count > 1 ? Array.from(String(count)) : []), ...keys];
}

/** Moves that a line edit starts with, which `.` does not repeat. */
const LEADS = new Set<Key>(["^", "$", "b"]);

/** An edit of the change with the keys it was given. */
interface MadeEdit extends PlanStep {
  readonly counted: boolean;
}

function orders<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, i) =>
    orders(items.filter((_, n) => n !== i)).map((rest) => [item, ...rest]),
  );
}

/** Makes macro tasks for one set of selected commands. */
export class MacroMaker {
  private readonly edits: readonly LineEdit[];
  /** The key that goes on to the next line. */
  private readonly next: Key | null;

  constructor(
    private readonly allowed: ReadonlySet<NormalCommand>,
    private readonly solver: EditSolver,
    private readonly random: Random,
  ) {
    this.edits = LINE_EDITS.filter((e) => e.needs.every((c) => allowed.has(c)));
    this.next = allowed.has("j") ? "j" : allowed.has("+") ? "+" : null;
  }

  /** Whether macros can be practiced with the selected commands. */
  get usable(): boolean {
    return (
      this.allowed.has("q") &&
      this.allowed.has("@") &&
      this.next !== null &&
      new Set(this.edits.map((e) => e.keys(() => ["x"])[0])).size >= 2
    );
  }

  /** A macro task from `start`, or null when none was found. */
  make(
    snippet: Snippet,
    lines: readonly string[],
    start: Position,
  ): EditCandidate | null {
    if (!this.usable || !this.next) return null;
    const options = this.solver.options;
    const movement = this.solver.movement(lines);
    const reached = movement.explore(
      placedCursor(start.line, start.col),
      MAX_KEYS,
    );
    // The cheapest way to each line.
    const toLine = new Map<number, number>();
    for (const id of bestByPosition(reached).values()) {
      const node = reached.get(id);
      if (!node) continue;
      const known = toLine.get(node.state.line);
      const best = known === undefined ? undefined : reached.get(known);
      if (!best || node.cost < best.cost) toLine.set(node.state.line, id);
    }
    const base = createState(lines, start, options);
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const count = pickWeighted(this.random, LINE_WEIGHTS);
      // Lines in a row with text on each, starting where reach can go.
      const blocks = [...toLine.keys()].filter(
        (line) =>
          line + count <= lines.length &&
          lines.slice(line, line + count).every((text) => text.trim() !== ""),
      );
      if (blocks.length === 0) continue;
      const first = pick(this.random, blocks);
      const id = toLine.get(first);
      if (id === undefined) continue;
      const reach = planTo(reached, id).steps.map(moveStep);
      const typed = () => typedText(this.random, snippet, 3);
      const body = this.body(typed);
      if (!body) continue;
      const task = this.task(base, reach, body, count);
      if (task) return task;
    }
    return null;
  }

  /** Two or three different edits. */
  private body(typed: () => Key[]): MadeEdit[] | null {
    const size = this.random() < 0.25 ? 3 : 2;
    const chosen: LineEdit[] = [];
    for (const edit of shuffle(this.random, this.edits)) {
      if (chosen.length === size) break;
      // Edits with the same first key could merge into one `.`.
      const first = edit.keys(() => ["x"])[0];
      if (chosen.some((c) => c.keys(() => ["x"])[0] === first)) continue;
      chosen.push(edit);
    }
    if (chosen.length < 2) return null;
    return chosen.map((e) => ({
      keys: e.keys(typed),
      groups: [e.group],
      counted: e.counted ?? false,
    }));
  }

  /**
   * The fewest keys that make each edit on all the lines before the next,
   * going down the lines and up again, with a count where that does it at
   * once and otherwise `.`; `Infinity` when none makes `target`.
   */
  private byEdit(
    at: EditorState,
    edits: readonly MadeEdit[],
    count: number,
    target: readonly string[],
  ): number {
    let least = Infinity;
    for (const order of orders(edits)) {
      const keys: Key[] = [];
      let down = true;
      for (const edit of order) {
        // A count works down from the top line.
        if (edit.counted && down) {
          keys.push(...counted(count, edit.keys));
          continue;
        }
        const lead = edit.keys.findIndex((k) => !LEADS.has(k));
        const again = this.allowed.has(".")
          ? [...edit.keys.slice(0, lead), "."]
          : edit.keys;
        keys.push(...edit.keys);
        for (let n = 1; n < count; n++) keys.push(down ? "j" : "k", ...again);
        down = !down;
      }
      if (keys.length < least && sameLines(typeKeys(at, keys).lines, target))
        least = keys.length;
    }
    return least;
  }

  /**
   * The task that records `edits` after `reach` and runs them on the next
   * `count - 1` lines, or null when that fails or is not worth a macro.
   */
  private task(
    base: EditorState,
    reach: readonly PlanStep[],
    edits: readonly MadeEdit[],
    count: number,
  ): EditCandidate | null {
    if (!this.next) return null;
    const body: PlanStep[] = [
      ...edits.map(({ keys, groups }) => ({ keys, groups })),
      { keys: [this.next], groups: ["basic-movement"] },
    ];
    const reachKeys = reach.flatMap((s) => s.keys);
    const bodyKeys = body.flatMap((s) => s.keys);
    const at = typeKeys(base, reachKeys);
    // The change made line by line, which the macro has to match.
    let expected = at;
    for (let n = 0; n < count; n++) {
      const before = expected.lines;
      expected = typeKeys(expected, bodyKeys);
      if (expected.mode !== "normal" || expected.pending.length > 0)
        return null;
      if (sameLines(before, expected.lines)) return null;
    }
    const runs = count - 1;
    const replay: PlanStep =
      this.allowed.has("Q") && base.options.flavor === "neovim"
        ? { keys: counted(runs, ["Q"]), groups: ["neovim-mappings"] }
        : { keys: counted(runs, ["@", REGISTER]), groups: ["macros"] };
    const steps: PlanStep[] = [
      { keys: ["q", REGISTER], groups: ["macros"] },
      ...body,
      { keys: ["q"], groups: ["macros"] },
      replay,
    ];
    const keys = keyCount(reach) + keyCount(steps);
    if (keys > MAX_MACRO_KEYS) return null;
    // Line by line, `.` can repeat the longest edit of each line but the
    // first; the macro has to be shorter than that.
    const sizes = edits.map((s) => s.keys.length);
    const each = sizes.reduce((n, k) => n + k, 0);
    const saved = Math.max(...sizes) - 1;
    const byLine = each + (count - 1) * (1 + each - saved);
    if (keyCount(steps) >= byLine) return null;
    if (keyCount(steps) >= this.byEdit(at, edits, count, expected.lines))
      return null;
    const done = typeKeys(
      at,
      steps.flatMap((s) => s.keys),
    );
    if (!sameLines(done.lines, expected.lines)) return null;
    if (done.mode !== "normal" || done.pending.length > 0) return null;
    if (done.recording !== null) return null;
    const hint = [...reach, ...steps];
    return {
      kind: "edit",
      target: done.lines,
      hint,
      optimal: keys,
      groups: [...new Set(hint.flatMap((s) => s.groups))],
      end: { line: done.cursor.line, col: done.cursor.col },
      shape: "fixed",
      fixed: { anchor: { line: at.cursor.line, col: at.cursor.col }, steps },
      edits: count,
      visual: null,
    };
  }
}
