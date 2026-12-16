/**
 * Practice tasks. A move task asks for the cursor to reach a cell; an edit
 * task asks for the text to become a target text, with the cursor anywhere.
 *
 * Tasks are made ahead of time, each starting where the last one's hint
 * ends. When the cursor ends somewhere else, the hint and the optimal count
 * are solved again from where it is.
 */
import type { GroupId } from "@/skills/catalog";
import type { PlanShape, PlanStep } from "@/solver/edit";
import type { Position } from "@/vim";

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

export interface EditTask extends TaskBase {
  readonly kind: "edit";
  /** The text to make. */
  readonly target: readonly string[];
  /** The shape of solutions the hint was searched among. */
  readonly shape: PlanShape;
  /** For a repeat task, how many times the change is made. */
  readonly edits: number;
}

export type Task = MoveTask | EditTask;

/** What a task wants the text to be: an edit's target, or no change. */
export function targetLines(task: Task): readonly string[] {
  return task.kind === "edit" ? task.target : task.lines;
}

/** Compares texts by content; the engine copies lines on every key. */
export function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

export class NoTaskError extends Error {
  constructor(message = "The selected skills cannot make tasks on any text") {
    super(message);
    this.name = "NoTaskError";
  }
}
