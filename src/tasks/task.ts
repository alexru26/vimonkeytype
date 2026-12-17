/**
 * Practice tasks. A move task asks for the cursor to reach a cell; a select
 * task for a region to be selected, in a given Visual mode and from either
 * end; and an edit task for the text to become a target text, with the cursor
 * anywhere.
 *
 * Tasks are made ahead of time, each starting where the last one's hint
 * ends. When the cursor ends somewhere else, the hint and the optimal count
 * are solved again from where it is.
 */
import type { GroupId } from "@/skills/catalog";
import type { PlanShape, PlanStep } from "@/solver/edit";
import type { SelectionGoal, VisualChange } from "@/solver/selection";
import { sameLines } from "@/solver/diff";
import type { Position, Selection } from "@/vim";

interface TaskBase {
  readonly snippetId: string;
  /** The text the task starts with. */
  readonly lines: readonly string[];
  readonly start: Position;
  /** The fewest-keystroke solution, shown as the hint. */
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

export interface SelectTask extends TaskBase {
  readonly kind: "select";
  readonly target: Selection;
  /** The selection the task starts with, to fix; null for normal mode. */
  readonly from: Selection | null;
}

export interface EditTask extends TaskBase {
  readonly kind: "edit";
  /** The text to make. */
  readonly target: readonly string[];
  /** The shape of solutions the hint was searched among. */
  readonly shape: PlanShape;
  /** For a repeat task, how many times the change is made. */
  readonly edits: number;
  /** The change to make through a selection, or null for any other way. */
  readonly visual: VisualChange | null;
}

export type Task = MoveTask | SelectTask | EditTask;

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

export class NoTaskError extends Error {
  constructor(message = "The selected skills cannot make tasks on any text") {
    super(message);
    this.name = "NoTaskError";
  }
}
