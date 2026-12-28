/**
 * Practice tasks. A move task asks for the cursor to reach a cell; a trip
 * for it to visit a few cells in order; a select task for a region to be
 * selected, in a given Visual mode and from either end; and an edit task for
 * the text to become a target text, with the cursor anywhere.
 *
 * Tasks are made ahead of time, each starting where the last one's hint
 * ends. When the cursor or the window ends somewhere else, the hint and the
 * optimal count are solved again from there.
 */
import type { GroupId } from "@/skills/catalog";
import type { PlanShape, PlanStep } from "@/solver/edit";
import type { ExName, ExWay } from "@/solver/ex";
import type { SelectionGoal, VisualChange } from "@/solver/selection";
import { sameLines } from "@/solver/diff";
import {
  createState,
  step,
  withSelection,
  type EditorState,
  type Flavor,
  type Key,
  type Position,
  type Selection,
} from "@/vim";
import { practiceOptions } from "./movement";

/** Where a task starts: the cursor, and the first line in the window. */
export interface TaskStart extends Position {
  readonly topline: number;
}

interface TaskBase {
  readonly snippetId: string;
  /** The language of the text, which decides how `gc` comments. */
  readonly language: string;
  /** The text the task starts with. */
  readonly lines: readonly string[];
  readonly start: Position;
  /** The first line in the window at the start, which `H` and `L` go by. */
  readonly topline: number;
  /**
   * The first task since the stream came to the text. It starts where it was
   * made to, even when the text on screen is the same.
   */
  readonly arrives?: boolean;
  /**
   * The fewest-keystroke solution, shown as the hint. For an ex task it is
   * the shortest with its command, even when other keys are fewer.
   */
  readonly hint: readonly PlanStep[];
  readonly optimal: number;
  /** The groups the hint uses, for the per-skill breakdown. */
  readonly groups: readonly GroupId[];
  /** Where the hint leaves the cursor, and so where the next task starts. */
  readonly end: Position;
}

export interface MoveTask extends TaskBase {
  readonly kind: "move";
  readonly target: Position;
}

/** A round trip: cells to visit in order, the last back where it began. */
export interface TripTask extends TaskBase {
  readonly kind: "trip";
  readonly targets: readonly Position[];
}

export interface SelectTask extends TaskBase {
  readonly kind: "select";
  readonly target: Selection;
  /** The selection the task starts with, to fix; null for normal mode. */
  readonly from: Selection | null;
}

/**
 * A hint built rather than searched for: the cell its built part starts
 * from, and that part. The hint is the way there, then the built part.
 */
export interface FixedHint {
  readonly anchor: Position;
  readonly steps: readonly PlanStep[];
}

export interface EditTask extends TaskBase {
  readonly kind: "edit";
  /** The text to make. */
  readonly target: readonly string[];
  /**
   * The shape of solutions the hint was searched among, or "fixed" for one
   * the edit solver cannot search, such as a macro.
   */
  readonly shape: PlanShape | "fixed";
  /** The built part of a "fixed" task's hint, unless `ex` gives the ways. */
  readonly fixed?: FixedHint;
  /** For a repeat task, how many times the change is made. */
  readonly edits: number;
  /** The change to make through a selection, or null for any other way. */
  readonly visual: VisualChange | null;
  /** The ex command to make the change with. */
  readonly ex?: ExChange;
}

/** An edit to make with an ex command. */
export interface ExChange {
  /** The command the statusline names, such as `:s`. */
  readonly command: ExName;
  /** The ways to make the change with it, from any cursor. */
  readonly ways: readonly ExWay[];
}

export type Task = MoveTask | TripTask | SelectTask | EditTask;

/**
 * The region to select for `task` while its text is `lines`: until the first
 * change for an edit made through a selection, and null for other tasks.
 */
export function regionOf(
  task: Task,
  lines: readonly string[],
): SelectionGoal | null {
  if (!sameLines(lines, task.lines)) return null;
  if (task.kind === "select")
    return { selection: task.target, accepts: "exact" };
  return task.kind === "edit" ? (task.visual?.goal ?? null) : null;
}

/** What a task wants the text to be: an edit's target, or no change. */
export function targetLines(task: Task): readonly string[] {
  return task.kind === "edit" ? task.target : task.lines;
}

/**
 * The editor as `task` was made to start: its window, and any selection.
 * `groups` are the skills practiced, by default those the hint uses.
 */
export function startEditor(
  task: Task,
  flavor: Flavor,
  groups: readonly GroupId[] = task.groups,
): EditorState {
  const options = practiceOptions(flavor, task.language, groups);
  const placed = createState(task.lines, task.start, options, task.topline);
  return task.kind === "select" && task.from
    ? withSelection(placed, task.from)
    : placed;
}

/** The keys `.` stands for in `state`: the last change, with a new count. */
function repeatedKeys({ mode, pending, redo }: EditorState): readonly Key[] {
  const isDigit = (key: Key) => /^\d$/.test(key);
  if (mode !== "normal" || !redo || !pending.every(isDigit)) return ["."];
  return pending.length > 0
    ? redo.slice(redo.findIndex((key) => !isDigit(key)))
    : redo;
}

/**
 * Whether the hint of `task` types text in place of text that spans lines, as
 * `2S` and `ci{` do: a key takes lines out and stays in Insert mode, where
 * text follows. The text alone does not tell: what is typed may be what a
 * delete would have left.
 */
export function typesOverLines(task: EditTask, flavor: Flavor): boolean {
  const written = (lines: readonly string[]) =>
    lines.join("").replace(/\s/g, "").length;
  let state = startEditor(task, flavor);
  /** How much text the last change over lines left, while still inserting. */
  let left: number | null = null;
  for (const key of task.hint.flatMap((s) => s.keys)) {
    for (const typed of key === "." ? repeatedKeys(state) : [key]) {
      const next = step(state, typed).state;
      if (next.mode !== "insert") left = null;
      else if (next.lines.length < state.lines.length)
        left = written(next.lines);
      else if (left !== null && written(next.lines) > left) return true;
      state = next;
    }
  }
  return false;
}

export class NoTaskError extends Error {
  constructor(
    message = "The selected skills cannot make tasks on the chosen texts",
  ) {
    super(message);
    this.name = "NoTaskError";
  }
}
