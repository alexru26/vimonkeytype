/**
 * Visual mode tasks: selecting a region, and changing text through one.
 *
 * Both keep to what Visual mode is good at. A region is several lines, a
 * block or a stretch of several words, never a single word, and a change is
 * one an operator and a motion would not make: it covers several lines. The
 * hint is the best way that goes through a selection, which the editor asks
 * for by showing the region and the mode.
 */
import { MAX_COLUMNS, MAX_LINES, type Snippet } from "@/content/snippet";
import {
  COMMANDS,
  allowedCommands,
  group,
  type GroupId,
  hintable,
} from "@/skills/catalog";
import { sameLines } from "@/solver/diff";
import type { EditPlan } from "@/solver/edit";
import { placedCursor } from "@/solver/movement";
import type {
  SelectionGoal,
  SelectionSolver,
  VisualChange,
} from "@/solver/selection";
import {
  TEXT_OBJECTS,
  createState,
  selectedLines,
  selectionOf,
  selectionRows,
  step,
  withSelection,
  type EditorState,
  type Key,
  type NormalCommand,
  type Position,
  type Selection,
  type VisualMode,
} from "@/vim";
import {
  MAKE_RUNS,
  MAX_EDIT_KEYS,
  hasTags,
  isBalanced,
  isMovement,
  isWhole,
  keepsStrings,
  typedText,
  type EditCandidate,
} from "./edit";
import { MAX_KEYS, MIN_KEYS, PRACTICE_OPTIONS } from "./movement";
import { pick, pickWeighted, type Random } from "./random";
import type { SelectTask } from "./task";

/** A select task, apart from the text it is on. */
export type SelectCandidate = Omit<
  SelectTask,
  "snippetId" | "language" | "lines" | "start" | "topline"
>;

/** The group that starts each kind of selection. */
export const MODE_GROUPS: Readonly<Record<VisualMode, GroupId>> = {
  visual: "visual-char",
  "visual-line": "visual-line",
  "visual-block": "visual-block",
};
const MODES = Object.keys(MODE_GROUPS) as VisualMode[];

/** Regions tried for one task before giving up on this kind of task. */
const TRIES = 14;
/** Regions drawn for one surround, as few blocks cut no word on any row. */
const SURROUND_TRIES = 60;
/** How far from the cursor, in lines, regions start. */
const REACH = 6;

/** How many lines regions of whole lines have. */
const LINE_COUNTS = new Map<number, number>([
  [2, 3],
  [3, 4],
  [4, 3],
  [5, 2],
  [6, 1],
]);
/** Lines of a characterwise region and of a block. */
const CHAR_LINES = new Map<number, number>([
  [1, 3],
  [2, 4],
  [3, 2],
  [4, 1],
]);
const BLOCK_LINES = new Map<number, number>([
  [2, 2],
  [3, 4],
  [4, 3],
  [5, 1],
]);

const MAX_BLOCK_WIDTH = 24;

/** Text a block insert puts in front of lines, as comments and lists do. */
const PREFIXES = ["// ", "# ", "- ", "> "] as const;
const SUFFIXES = [";", ",", ".", " //"] as const;

/** A kind of change, by the command that makes it on a selection. */
type Operation =
  | "delete"
  | "change"
  | "case"
  | "indent"
  | "join"
  | "replace"
  | "increment"
  | "copy"
  | "move"
  | "insert"
  | "append"
  | "append-end"
  | "surround";

/** Commands that work on whole lines whatever part of them is selected. */
const ON_LINES = new Set<Operation>(["indent", "join"]);

interface Token {
  readonly start: number;
  /** The last character. */
  readonly end: number;
}

/** Words and runs of punctuation, where regions start and end. */
function tokens(text: string): Token[] {
  return [...text.matchAll(/\w+|[^\s\w]+/g)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length - 1,
  }));
}

function typeKeys(state: EditorState, keys: readonly Key[]): EditorState {
  return keys.reduce((s, key) => step(s, key).state, state);
}

/** Makes Visual mode tasks for one set of selected groups. */
export class VisualMaker {
  private readonly allowed: ReadonlySet<NormalCommand>;
  private readonly modes: readonly VisualMode[];
  private readonly moves: boolean;

  constructor(
    private readonly groups: readonly GroupId[],
    private readonly solver: SelectionSolver,
    private readonly random: Random,
  ) {
    this.allowed = allowedCommands(groups);
    this.modes = MODES.filter((m) => groups.includes(MODE_GROUPS[m]));
    this.moves = groups.some(isMovement);
  }

  /**
   * A task from `start` that practices `focus`, or null when none was found.
   * A kind of selection is practiced by selecting regions and, with a group
   * that changes text, by changing text through one: half of each.
   */
  make(
    snippet: Snippet,
    lines: readonly string[],
    start: Position,
    focus: GroupId,
  ): SelectCandidate | EditCandidate | null {
    if (focus === "visual-extras") return this.adjustTask(lines, start);
    if (group(focus).category === "text-objects")
      return this.objectTask(lines, start, focus);
    const mode = this.modes.find((m) => MODE_GROUPS[m] === focus);
    if (!mode) return null;
    const select = () => this.selectTask(lines, start, mode);
    const operations = this.operations(mode);
    if (operations.length === 0) return select();
    const change = () =>
      this.changeTask(snippet, lines, start, mode, operations);
    return this.random() < 0.5
      ? (change() ?? select())
      : (select() ?? change());
  }

  private allows(...commands: NormalCommand[]): boolean {
    return commands.some((c) => this.allowed.has(c));
  }

  private selectCandidate(
    lines: readonly string[],
    start: Position,
    target: Selection,
    focus: GroupId,
    from: Selection | null = null,
  ): SelectCandidate | null {
    const plan = this.solver.select(
      lines,
      { cursor: placedCursor(start.line, start.col), selection: from },
      { selection: target, accepts: "exact" },
      { maxKeys: MAX_KEYS, prefer: focus },
    );
    if (!plan || plan.keystrokes < MIN_KEYS) return null;
    const groups = groupsOf(plan);
    if (!groups.includes(focus)) return null;
    return {
      kind: "select",
      target,
      from,
      hint: plan.steps,
      optimal: plan.keystrokes,
      groups,
      end: normalCursor(lines, plan.end),
    };
  }

  /** Selecting a region from normal mode. */
  private selectTask(
    lines: readonly string[],
    start: Position,
    mode: VisualMode,
  ): SelectCandidate | null {
    for (let n = 0; n < TRIES; n++) {
      const region = this.region(lines, start, mode);
      const task =
        region && this.selectCandidate(lines, start, region, MODE_GROUPS[mode]);
      if (task) return task;
    }
    return null;
  }

  /** Selecting what a text object takes, where that is more than a word. */
  private objectTask(
    lines: readonly string[],
    start: Position,
    focus: GroupId,
  ): SelectCandidate | null {
    const objects = TEXT_OBJECTS.filter(
      (o) => COMMANDS[o].group === focus && hintable(o) && this.allowed.has(o),
    );
    if (objects.length === 0 || !this.modes.includes("visual")) return null;
    for (let n = 0; n < 3 * TRIES; n++) {
      const at = this.moves ? this.cell(lines, start) : start;
      if (!at) return null;
      const object = Array.from(pick(this.random, objects));
      const count = focus === "word-objects" ? pick(this.random, [2, 3, 4]) : 1;
      const state = typeKeys(createState(lines, at, this.solver.options), [
        "v",
        ...(count > 1 ? [String(count)] : []),
        ...object,
      ]);
      const region = selectionOf(state);
      if (!region || !isWide(lines, region)) continue;
      // Not what the last task ended with selected.
      const { line, col } = region.cursor;
      if (line === start.line && col === start.col) continue;
      const task = this.selectCandidate(lines, start, region, focus);
      if (task) return task;
    }
    return null;
  }

  /**
   * A selection whose other end is in the wrong place, to fix with `o`. The
   * cursor is where the last task left it.
   */
  private adjustTask(
    lines: readonly string[],
    start: Position,
  ): SelectCandidate | null {
    if (this.modes.length === 0) return null;
    for (let n = 0; n < 2 * TRIES; n++) {
      const mode = pick(this.random, this.modes);
      const right = this.otherEnd(lines, start, mode);
      const wrong = this.otherEnd(lines, start, mode);
      if (!right || !wrong) continue;
      if (Math.abs(right.line - wrong.line) > 3) continue;
      const selection = (anchor: Position): Selection => ({
        mode,
        anchor,
        cursor: start,
        toLineEnd: false,
      });
      const target = selection(right);
      if (!isWide(lines, target)) continue;
      if (mode === "visual-block" && !isFilled(lines, target)) continue;
      const task = this.selectCandidate(
        lines,
        start,
        target,
        "visual-extras",
        selection(wrong),
      );
      if (task) return task;
    }
    return null;
  }

  /** Somewhere a selection with its cursor at `cursor` can start. */
  private otherEnd(
    lines: readonly string[],
    cursor: Position,
    mode: VisualMode,
  ): Position | null {
    const line = this.lineNear(lines, cursor.line);
    const found = tokens(lines[line] ?? "");
    if (found.length === 0) return null;
    if (mode === "visual-line") return { line, col: 0 };
    const token = pick(this.random, found);
    const before =
      mode === "visual"
        ? line < cursor.line ||
          (line === cursor.line && token.start < cursor.col)
        : token.start < cursor.col;
    return { line, col: before ? token.start : token.end };
  }

  /** A line within reach of `line`. */
  private lineNear(lines: readonly string[], line: number): number {
    const from = Math.max(0, line - REACH);
    const to = Math.min(lines.length - 1, line + REACH);
    return from + Math.floor(this.random() * (to - from + 1));
  }

  private cell(lines: readonly string[], start: Position): Position | null {
    const line = this.lineNear(lines, start.line);
    const found = tokens(lines[line] ?? "");
    return found.length > 0
      ? { line, col: pick(this.random, found).start }
      : null;
  }

  /**
   * A region worth selecting in `mode`, or null when the lines drawn do not
   * have one. `long` asks for several lines.
   */
  private region(
    lines: readonly string[],
    start: Position,
    mode: VisualMode,
    long = false,
  ): Selection | null {
    const counts = {
      visual: CHAR_LINES,
      "visual-line": LINE_COUNTS,
      "visual-block": BLOCK_LINES,
    }[mode];
    const count = pickWeighted(this.random, counts);
    if (long && count < 2) return null;
    const top = this.lineNear(lines, start.line);
    const bottom = top + count - 1;
    if (bottom >= lines.length) return null;
    const first = tokens(lines[top] ?? "");
    const last = tokens(lines[bottom] ?? "");
    if (first.length === 0 || last.length === 0) return null;
    if (mode === "visual-line") return lineSelection(top, bottom);
    if (mode === "visual-block") return this.block(lines, top, bottom);
    const from = pick(this.random, first);
    const to = pick(this.random, last);
    if (count === 1 && from.start >= to.start) return null;
    // From the first word of a line to the last of one, a selection looks
    // like whole lines.
    if (from === first[0] && to === last.at(-1)) return null;
    const region: Selection = {
      mode,
      anchor: { line: top, col: from.start },
      cursor: { line: bottom, col: to.end },
      toLineEnd: false,
    };
    return isWide(lines, region) ? region : null;
  }

  /**
   * A block over the lines, with text in it on each of them. Its edges line
   * up with words on at least two of the lines, as columns worth selecting
   * do.
   */
  private block(
    lines: readonly string[],
    top: number,
    bottom: number,
  ): Selection | null {
    const rows = lines.slice(top, bottom + 1);
    const left = this.sharedColumn(rows, "start");
    if (left === null) return null;
    const right = this.sharedColumn(rows, "end", left + 1);
    if (right === null || right - left >= MAX_BLOCK_WIDTH) return null;
    const region: Selection = {
      mode: "visual-block",
      anchor: { line: top, col: left },
      cursor: { line: bottom, col: right },
      toLineEnd: false,
    };
    return isFilled(lines, region) ? region : null;
  }

  /**
   * A column from `from` on that every row reaches, where a word starts or
   * ends on at least two rows.
   */
  private sharedColumn(
    rows: readonly string[],
    edge: "start" | "end",
    from = 0,
  ): number | null {
    const counts = new Map<number, number>();
    for (const row of rows) {
      for (const token of tokens(row)) {
        const col = token[edge];
        counts.set(col, (counts.get(col) ?? 0) + 1);
      }
    }
    const shared = [...counts]
      .filter(([col, n]) => n >= 2 && col >= from)
      .map(([col]) => col)
      .filter((col) => rows.every((row) => row.length > col));
    return shared.length > 0 ? pick(this.random, shared) : null;
  }

  /** The changes the selected groups can make on a selection. */
  private operations(mode: VisualMode): Operation[] {
    const out: Operation[] = [];
    const block = mode === "visual-block";
    const lines = mode === "visual-line";
    if (this.allows("d")) out.push("delete");
    if (this.allows("c")) out.push("change");
    if (this.allows("gu")) out.push("case");
    if (this.allows("<C-a>") && mode !== "visual") out.push("increment");
    if (this.allows("v_S")) out.push("surround");
    if (this.allows("y") && lines) {
      out.push("copy");
      if (this.allows("d")) out.push("move");
    }
    // `V` says better than `v` that these work on whole lines.
    if (lines || (mode === "visual" && !this.modes.includes("visual-line"))) {
      if (this.allows(">")) out.push("indent");
      if (this.allows("J")) out.push("join");
    }
    if (block) {
      out.push("insert", "append");
      if (this.allows("$")) out.push("append-end");
      if (this.allows("r")) out.push("replace");
    }
    return out;
  }

  /** Changing text through a selection of several lines. */
  private changeTask(
    snippet: Snippet,
    lines: readonly string[],
    start: Position,
    mode: VisualMode,
    operations: readonly Operation[],
  ): EditCandidate | null {
    for (let n = 0; n < TRIES; n++) {
      const operation = pick(this.random, operations);
      const drafted = this.draft(snippet, lines, start, mode, operation);
      if (!drafted) continue;
      const { change, target } = drafted;
      const plan = this.solver.change(
        lines,
        placedCursor(start.line, start.col),
        change,
        target,
        {
          maxKeys: MAX_EDIT_KEYS,
          prefer: MODE_GROUPS[mode],
          maxRuns: MAKE_RUNS,
        },
      );
      if (!plan) continue;
      const groups = groupsOf(plan);
      if (!groups.includes(MODE_GROUPS[mode])) continue;
      return {
        kind: "edit",
        target,
        hint: plan.steps,
        optimal: plan.keystrokes,
        groups,
        end: { line: plan.end.line, col: plan.end.col },
        shape: "single",
        edits: 1,
        visual: change,
      };
    }
    return null;
  }

  /** A region and a command on it, with the text they make. */
  private draft(
    snippet: Snippet,
    lines: readonly string[],
    start: Position,
    mode: VisualMode,
    operation: Operation,
  ): { change: VisualChange; target: readonly string[] } | null {
    const region = this.regionFor(lines, start, mode, operation);
    if (!region) return null;
    const commands = this.commands(snippet, lines, region, operation);
    if (!commands) return null;
    const state = withSelection(
      createState(lines, start, this.solver.options),
      region,
    );
    const after = typeKeys(state, commands.flat());
    if (after.mode !== "normal" || after.pending.length > 0) return null;
    const put = operation === "copy" || operation === "move";
    const target = put ? this.putLines(after) : after.lines;
    if (!target || sameLines(target, lines)) return null;
    if (outgrows(lines, target)) return null;
    if (!put && !usesWhole(lines, target, region, operation)) return null;
    if (mode === "visual" && !ON_LINES.has(operation)) {
      // `V` would do the same: not a characterwise change.
      const { top, bottom } = selectedLines(region);
      const whole = typeKeys(
        withSelection(state, lineSelection(top, bottom)),
        commands.flat(),
      );
      if (sameLines(whole.lines, target)) return null;
    }
    const goal: SelectionGoal = {
      selection: region,
      accepts: ON_LINES.has(operation)
        ? "lines"
        : operation === "append-end"
          ? "line-ends"
          : "exact",
    };
    return { change: { goal, commands, put }, target };
  }

  private regionFor(
    lines: readonly string[],
    start: Position,
    mode: VisualMode,
    operation: Operation,
  ): Selection | null {
    if (operation === "join") {
      // Two lines join with `J` alone.
      const region = this.region(lines, start, "visual-line");
      if (!region) return null;
      const { top, bottom } = selectedLines(region);
      return bottom - top < 2 ? null : { ...region, mode };
    }
    if (ON_LINES.has(operation)) {
      const region = this.region(lines, start, "visual-line");
      return region && { ...region, mode };
    }
    if (operation === "surround") {
      for (let n = 0; n < SURROUND_TRIES; n++) {
        const region = this.region(lines, start, mode);
        if (region && isSurroundable(lines, region)) return region;
      }
      return null;
    }
    if (mode !== "visual-block") return this.region(lines, start, mode, true);
    const count = pickWeighted(this.random, BLOCK_LINES);
    const top = this.lineNear(lines, start.line);
    const bottom = top + count - 1;
    const rows = lines.slice(top, bottom + 1);
    if (bottom >= lines.length || rows.some((row) => row.trim() === ""))
      return null;
    switch (operation) {
      case "insert":
      case "append": {
        // Mostly in front of the text, as when commenting lines out.
        const indent = Math.min(...rows.map((row) => row.search(/\S/)));
        if (operation === "insert" && this.random() < 0.6)
          return columnSelection(top, bottom, indent);
        const edge = operation === "insert" ? "start" : "end";
        const col = this.sharedColumn(rows, edge);
        return col === null ? null : columnSelection(top, bottom, col);
      }
      case "append-end": {
        const left = Math.min(...rows.map((row) => row.length - 1));
        return { ...columnSelection(top, bottom, left), toLineEnd: true };
      }
      default:
        return this.block(lines, top, bottom);
    }
  }

  /** The keys that run `operation` on `region`, one list per command. */
  private commands(
    snippet: Snippet,
    lines: readonly string[],
    region: Selection,
    operation: Operation,
  ): Key[][] | null {
    const typed = (text: readonly Key[]): Key[] => [...text, "<Esc>"];
    const lineMode = region.mode === "visual-line";
    switch (operation) {
      case "delete":
      case "move":
        return [["d"]];
      case "copy":
        return [["y"]];
      case "change": {
        const text = typedText(this.random, snippet, 5);
        // A text with the same ends would do with a smaller region.
        const rows = [
          ...selectionRows(lines, region, PRACTICE_OPTIONS.tabstop),
        ].map(([line, { from, to }]) => (lines[line] ?? "").slice(from, to));
        const first = rows[0]?.charAt(0);
        const last = rows.at(-1)?.at(-1);
        if (text[0] === first || text.at(-1) === last) return null;
        return [["c"], typed(text)];
      }
      case "case": {
        const toggle: Key[] = this.allows("~") ? ["~"] : ["g", "~"];
        return [pick(this.random, [["u"], ["U"], toggle])];
      }
      case "indent": {
        const { top, bottom } = selectedLines(region);
        const indented = lines
          .slice(top, bottom + 1)
          .every((row) => /^\s/.test(row));
        const twice = this.random() < 0.2 ? ["2"] : [];
        return [[...twice, indented && this.random() < 0.5 ? "<" : ">"]];
      }
      case "join":
        return [this.random() < 0.75 ? ["J"] : ["g", "J"]];
      case "replace":
        return [["r", pick(this.random, ["-", "x", "*", ".", "_"])]];
      case "increment": {
        const command = pick(this.random, ["<C-a>", "<C-x>"]);
        const roll = this.random();
        if (roll < 0.25) return [["g", command]];
        return [
          roll < 0.5 ? [String(2 + Math.floor(roll * 12)), command] : [command],
        ];
      }
      case "surround": {
        const tags = hasTags(snippet);
        const key =
          tags && this.random() < 0.6
            ? "t"
            : pick(this.random, [")", "}", "]", ...(lineMode ? [] : ['"'])]);
        const name = key === "t" ? pick(this.random, ["b", "p", "div"]) : "";
        return [["S", key, ...(key === "t" ? [...name, "<CR>"] : [])]];
      }
      case "insert":
        return [["I"], typed(this.insertText(snippet, PREFIXES))];
      case "append":
        return [["A"], typed(typedText(this.random, snippet, 3))];
      case "append-end":
        return [["A"], typed(this.insertText(snippet, SUFFIXES))];
    }
  }

  private insertText(snippet: Snippet, usual: readonly string[]): Key[] {
    return this.random() < 0.7
      ? Array.from(pick(this.random, usual))
      : typedText(this.random, snippet, 4);
  }

  /** The text after putting what `state` took on a line near the cursor. */
  private putLines(state: EditorState): readonly string[] | null {
    const command = this.allowed.has("p") ? "p" : null;
    if (!command) return null;
    const line = this.moves
      ? this.lineNear(state.lines, state.cursor.line)
      : state.cursor.line;
    const at = { ...state, cursor: { line, col: 0 } };
    return typeKeys(at, [this.random() < 0.8 ? "p" : "P"]).lines;
  }
}

function lineSelection(top: number, bottom: number): Selection {
  return {
    mode: "visual-line",
    anchor: { line: top, col: 0 },
    cursor: { line: bottom, col: 0 },
    toLineEnd: false,
  };
}

/** A block one column wide. */
function columnSelection(top: number, bottom: number, col: number): Selection {
  return {
    mode: "visual-block",
    anchor: { line: top, col },
    cursor: { line: bottom, col },
    toLineEnd: false,
  };
}

/** Whether a region is more than a word: several lines, or several words. */
function isWide(lines: readonly string[], region: Selection): boolean {
  const { top, bottom } = selectedLines(region);
  if (top !== bottom) return true;
  if (region.mode !== "visual") return false;
  const row = selectionRows(lines, region, PRACTICE_OPTIONS.tabstop).get(top);
  return /\w\W+\w/.test((lines[top] ?? "").slice(row?.from, row?.to));
}

/** Whether a change made the text too large to show whole. */
function outgrows(
  lines: readonly string[],
  target: readonly string[],
): boolean {
  if (target.length > Math.max(MAX_LINES, lines.length)) return true;
  const known = new Set(lines);
  return target.some((line) => line.length > MAX_COLUMNS && !known.has(line));
}

/** Whether a block is wider than a column and has text on each line. */
function isFilled(lines: readonly string[], region: Selection): boolean {
  if (region.anchor.col === region.cursor.col) return false;
  const rows = selectionRows(lines, region, PRACTICE_OPTIONS.tabstop);
  return [...rows].every(([line, { from, to }]) =>
    /\S/.test((lines[line] ?? "").slice(from, to)),
  );
}

/**
 * Whether a region takes both or neither of every pair of brackets and
 * quotes, and a block also cuts no word on any of its rows.
 */
function isSurroundable(lines: readonly string[], region: Selection): boolean {
  const rows = [...selectionRows(lines, region, PRACTICE_OPTIONS.tabstop)];
  if (region.mode === "visual-block")
    return rows.every(([line, { from, to }]) =>
      isWhole(lines[line] ?? "", from, to),
    );
  // The new lines are not indented, so neither is the text.
  const { top, bottom } = selectedLines(region);
  if (
    region.mode === "visual-line" &&
    ![top, bottom].every((line) => /^\S/.test(lines[line] ?? ""))
  )
    return false;
  const text = rows.map(([line, { from, to }]) =>
    (lines[line] ?? "").slice(from, to),
  );
  return (
    rows.every(([line, { from, to }]) =>
      keepsStrings(lines[line] ?? "", from, to),
    ) && isBalanced(text.join("\n"))
  );
}

/**
 * Whether a change of case or number reaches both ends of its region, so the
 * region asked for is no larger than the change.
 */
function usesWhole(
  lines: readonly string[],
  target: readonly string[],
  region: Selection,
  operation: Operation,
): boolean {
  if (operation === "indent") {
    const { top, bottom } = selectedLines(region);
    return [top, bottom].every((line) => lines[line] !== target[line]);
  }
  if (operation !== "case" && operation !== "increment") return true;
  const rows = [...selectionRows(lines, region, PRACTICE_OPTIONS.tabstop)];
  const changed = (line: number, col?: number): boolean => {
    const a = lines[line] ?? "";
    const b = target[line] ?? "";
    return col === undefined ? a !== b : a.charAt(col) !== b.charAt(col);
  };
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) return false;
  if (!changed(first[0]) || !changed(last[0])) return false;
  if (operation === "increment" || region.mode === "visual-line") return true;
  if (region.mode === "visual")
    return changed(first[0], first[1].from) && changed(last[0], last[1].to - 1);
  return (
    rows.some(([line, row]) => changed(line, row.from)) &&
    rows.some(([line, row]) => changed(line, row.to - 1))
  );
}

function groupsOf(plan: EditPlan): GroupId[] {
  return [...new Set(plan.steps.flatMap((s) => s.groups))];
}

/** Where leaving Visual mode with the cursor at `pos` puts it. */
export function normalCursor(
  lines: readonly string[],
  { line, col }: Position,
): Position {
  return createState(lines, { line, col }, PRACTICE_OPTIONS).cursor;
}
