/**
 * Macro tasks: the same change on each of a few lines in a row, made by
 * recording it once and running it on the rest (`qq...jq3@q`). The change
 * is two or three edits, so `.` alone cannot repeat it.
 *
 * The hint is built, not searched: the edit solver plans a few edits, not a
 * change made over and over. A task is only made when the macro beats both
 * making the change line by line, with `.` repeating one edit of each, and
 * making each edit on every line before the next, with a count, `.` or a
 * blockwise selection. So the macro is the way to practice.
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
  /**
   * The edit works on a blockwise selection of the lines, once these keys
   * have extended it.
   */
  readonly block?: readonly Key[];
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
    block: [],
  },
  {
    needs: ["A"],
    group: "insert-append",
    keys: (typed) => ["A", ...typed(), "<Esc>"],
    block: ["$"],
  },
  {
    needs: ["^", "x"],
    group: "single-chars",
    keys: () => ["^", "x"],
    block: [],
  },
  { needs: ["$", "x"], group: "single-chars", keys: () => ["$", "x"] },
  {
    needs: ["^", "~"],
    group: "single-chars",
    keys: () => ["^", "~"],
    block: [],
  },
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
  readonly block: readonly Key[] | null;
}

/** Keys that make an edit on all the lines, from one end of them. */
interface Pass {
  readonly keys: readonly Key[];
  /** It leaves the cursor on the first line, rather than the last. */
  readonly top: boolean;
}

/** A cell to start the change from, and the keys that go there. */
interface Way {
  readonly keys: readonly Key[];
  /** It is on the first of the lines, rather than the last. */
  readonly top: boolean;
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
    const cells = bestByPosition(reached);
    for (const id of cells.values()) {
      const node = reached.get(id);
      if (!node) continue;
      const known = toLine.get(node.state.line);
      const best = known === undefined ? undefined : reached.get(known);
      if (!best || node.cost < best.cost) toLine.set(node.state.line, id);
    }
    const keysTo = (id: number | undefined) =>
      id === undefined
        ? []
        : [planTo(reached, id).steps.flatMap((s) => moveStep(s).keys)];
    // The edits can start at either end of the lines, `I` at their indent.
    const endWays = (first: number, count: number): Way[] =>
      [first, first + count - 1].flatMap((line) => {
        const indent = (lines[line] ?? "").search(/\S/);
        return [toLine.get(line), cells.get(`${line}:${indent}`)]
          .flatMap(keysTo)
          .map((keys) => ({ keys, top: line === first }));
      });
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
      const others = endWays(first, count);
      const task = this.task(base, reach, body, count, others);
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
      block: (this.allowed.has("<C-v>") && e.block) || null,
    }));
  }

  /**
   * Every way to make `edit` on all the lines at once, or on one after the
   * other, from the first line (`top`) or the last. Not all of them work.
   */
  private passes(edit: MadeEdit, count: number, top: boolean): Pass[] {
    const { keys, block } = edit;
    const found: Pass[] = [];
    const on = top ? ["j", "+"] : ["k", "-"];
    const many = (key: Key) => counted(count - 1, [key]);
    // An operator leaves the cursor on the first line it takes.
    if (edit.counted) {
      if (top) found.push({ keys: counted(count, keys), top: true });
      for (const key of on)
        found.push({ keys: [...keys.slice(0, -1), ...many(key)], top: true });
    }
    const lead = keys.findIndex((k) => !LEADS.has(k));
    const [leading, change] = [keys.slice(0, lead), keys.slice(lead)];
    // So does a block.
    if (block)
      for (const first of [[], ["^"]])
        for (const key of on)
          found.push({
            keys: [...first, "<C-v>", ...many(key), ...block, ...change],
            top: true,
          });
    // One line after the other. `+` and `-` go to the first character, as
    // `^` does.
    for (const again of [["."], change])
      for (const key of on)
        for (const lead of key === "+" || key === "-"
          ? [leading, leading.filter((k) => k !== "^")]
          : [leading]) {
          const next = [key, ...lead, ...again];
          const rest = Array.from({ length: count - 1 }, () => next).flat();
          found.push({ keys: [...keys, ...rest], top: !top });
        }
    return found.filter(
      ({ keys }, i) =>
        found.findIndex((o) => o.keys.join() === keys.join()) === i,
    );
  }

  /**
   * Whether making each edit on all the lines before the next makes
   * `target` in at most `most` keys, in any order and by any of `passes`.
   */
  private byEdit(
    base: EditorState,
    ways: readonly Way[],
    edits: readonly MadeEdit[],
    count: number,
    target: readonly string[],
    most: number,
  ): boolean {
    const allows = (c: NormalCommand) => this.allowed.has(c);
    const type = (from: EditorState, keys: readonly Key[]) => {
      let state = from;
      for (const key of keys) {
        const result = step(state, key, allows);
        if (result.blocked !== null) return null;
        state = result.state;
      }
      return state.mode === "normal" && state.pending.length === 0
        ? state
        : null;
    };
    const known = new Map<string, readonly Pass[]>();
    const passesOf = (edit: MadeEdit, top: boolean) => {
      const key = `${top} ${edit.keys.join(" ")}`;
      const found = known.get(key) ?? this.passes(edit, count, top);
      known.set(key, found);
      return found;
    };
    const tryFrom = (
      state: EditorState,
      typed: number,
      top: boolean,
      left: readonly MadeEdit[],
    ): boolean => {
      if (left.length === 0) return sameLines(state.lines, target);
      return left.some((edit) =>
        passesOf(edit, top).some((pass) => {
          const keys = typed + pass.keys.length;
          // Every edit still to come takes two keys at least.
          if (keys + 2 * (left.length - 1) > most) return false;
          const after = type(state, pass.keys);
          return (
            after !== null &&
            tryFrom(
              after,
              keys,
              pass.top,
              left.filter((e) => e !== edit),
            )
          );
        }),
      );
    };
    return ways.some(({ keys, top }) => {
      const at = type(base, keys);
      return at !== null && tryFrom(at, keys.length, top, edits);
    });
  }

  /**
   * The task that records `edits` after `reach` and runs them on the next
   * `count - 1` lines, or null when that fails or is not worth a macro.
   * `others` are more ways to start making the edits without one.
   */
  private task(
    base: EditorState,
    reach: readonly PlanStep[],
    edits: readonly MadeEdit[],
    count: number,
    others: readonly Way[],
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
    const ways = [{ keys: reachKeys, top: true }, ...others];
    if (this.byEdit(base, ways, edits, count, expected.lines, keys))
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
