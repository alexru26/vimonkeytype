/**
 * The task stream: move and edit tasks for the selected groups, one group's
 * turn after another. Movement groups make move tasks; the others make edit
 * tasks, which change the text the following tasks work on. The text
 * switches every few tasks.
 *
 * Each task starts where the last one's hint ends, so the stream can run
 * ahead of the person typing.
 */
import { CORPUS, type Snippet } from "@/content/corpus";
import { allowedCommands, group, type GroupId } from "@/skills/catalog";
import { EditSolver, moveStep } from "@/solver/edit";
import { placedCursor, solveMove } from "@/solver/movement";
import type { Position } from "@/vim";
import { EditMaker, idleGroups, isMovement } from "./edit";
import {
  FocusCycle,
  MAX_KEYS,
  PRACTICE_OPTIONS,
  TASKS_PER_TEXT,
  fittingSnippets,
  pickTarget,
  randomStart,
} from "./movement";
import { pick, shuffle, type Random } from "./random";
import { NoTaskError, type Task } from "./task";

/** Where the stream is: a text, as edited so far, and the cursor on it. */
interface Place {
  readonly snippet: Snippet;
  readonly lines: readonly string[];
  readonly cursor: Position;
}

/** The groups that make tasks: the selected ones minus any left idle. */
export function workingGroups(groups: readonly GroupId[]): GroupId[] {
  for (const g of groups) group(g);
  const idle = idleGroups(groups);
  return groups.filter((g) => !idle.includes(g));
}

let shared: { key: string; solver: EditSolver } | null = null;

/**
 * The solver for a set of groups. Kept between streams, so the next test
 * with the same skills, and re-solves, reuse what it learned of each text.
 */
function solverFor(groups: readonly GroupId[]): EditSolver {
  const key = [...groups].sort().join(",");
  if (shared?.key !== key) {
    shared = {
      key,
      solver: new EditSolver(allowedCommands(groups), PRACTICE_OPTIONS),
    };
  }
  return shared.solver;
}

/** Makes one task at a place, trying the groups in turn order. */
class TaskMaker {
  private readonly solver: EditSolver;
  private readonly edits: EditMaker;

  constructor(
    groups: readonly GroupId[],
    private readonly random: Random,
  ) {
    this.solver = solverFor(groups);
    this.edits = new EditMaker(groups, this.solver, random);
  }

  /**
   * A task at `place` for the first group in `order` that can make one, or
   * null when none can there. `used` holds cells move tasks avoid.
   */
  make(
    place: Place,
    order: readonly GroupId[],
    used: ReadonlySet<string>,
  ): Task | null {
    const { snippet, lines, cursor } = place;
    const moves = order.filter(isMovement);
    for (const focus of order) {
      const common = { snippetId: snippet.id, lines, start: cursor };
      if (isMovement(focus)) {
        // Move tasks favor the focus, then the other movement groups.
        const found = pickTarget(
          this.solver.movement(lines),
          lines,
          cursor,
          [focus, ...moves.filter((g) => g !== focus)],
          used,
          this.random,
        );
        if (found) return { ...common, ...found };
        continue;
      }
      const edit = this.edits.make(snippet, lines, cursor, focus);
      if (edit) return { ...common, ...edit };
    }
    return null;
  }
}

/** An endless stream of tasks for the selected groups. */
export class TaskStream {
  private readonly maker: TaskMaker;
  private readonly focus: FocusCycle;
  private readonly snippets: Snippet[];
  private place: Place | null = null;
  private onText = 0;

  constructor(
    groups: readonly GroupId[],
    private readonly random: Random,
    corpus: readonly Snippet[] = CORPUS,
  ) {
    const working = workingGroups(groups);
    if (working.length === 0) throw new NoTaskError();
    this.maker = new TaskMaker(groups, random);
    this.focus = new FocusCycle(working, random);
    this.snippets = fittingSnippets(working, corpus);
  }

  private switchText(): Place {
    const current = this.place?.snippet;
    const others = this.snippets.filter((s) => s !== current);
    const snippet = pick(
      this.random,
      others.length > 0 ? others : this.snippets,
    );
    this.onText = 0;
    return {
      snippet,
      lines: snippet.lines,
      cursor: randomStart(snippet.lines, this.random),
    };
  }

  next(): Task {
    const order = this.focus.next();
    for (let attempt = 0; attempt < this.snippets.length * 3; attempt++) {
      if (!this.place || this.onText >= TASKS_PER_TEXT) {
        this.place = this.switchText();
      }
      const task = this.maker.make(this.place, order, new Set());
      if (!task) {
        // Nothing to do from here: try another text.
        this.onText = TASKS_PER_TEXT;
        continue;
      }
      this.place = { ...this.place, ...after(task) };
      this.onText++;
      return task;
    }
    throw new NoTaskError();
  }
}

/** A task's hint and counts, solved again from another cursor. */
export interface Resolved {
  readonly hint: Task["hint"];
  readonly optimal: number;
  readonly groups: readonly GroupId[];
  readonly end: Position;
}

/**
 * Solves `task` again from `from`, where the last task left the cursor
 * instead of where its hint would have. Null when no solution fits.
 */
export function resolveTask(
  groups: readonly GroupId[],
  task: Task,
  from: Position,
): Resolved | null {
  const solver = solverFor(groups);
  const movement = solver.movement(task.lines);
  const cursor = placedCursor(from.line, from.col);
  if (task.kind === "move") {
    const plan = solveMove(movement, cursor, task.target, MAX_KEYS + 4);
    if (!plan) return null;
    return {
      hint: plan.steps.map(moveStep),
      optimal: plan.keystrokes,
      groups: [...new Set(plan.steps.map((s) => s.group))],
      end: task.target,
    };
  }
  // Going to the planned start and typing the hint is one way; the best
  // is no longer than that.
  const back = solveMove(movement, cursor, task.start, MAX_KEYS);
  const plan = solver.solve(
    solver.startState(task.lines, cursor),
    task.target,
    {
      maxKeys: (back?.keystrokes ?? MAX_KEYS) + task.optimal,
      shape: task.shape,
      maxEdits: task.edits,
    },
  );
  if (!plan) return null;
  return {
    hint: plan.steps,
    optimal: plan.keystrokes,
    groups: [...new Set(plan.steps.flatMap((s) => s.groups))],
    end: { line: plan.end.line, col: plan.end.col },
  };
}

/** The text and cursor a task leaves when solved as its hint does. */
function after(task: Task): { lines: readonly string[]; cursor: Position } {
  return {
    lines: task.kind === "edit" ? task.target : task.lines,
    cursor: task.end,
  };
}

/**
 * A document for the "clear a document" goal: one text with `count` tasks
 * in a fixed order. Move tasks on it never share a target cell.
 */
export function taskDocument(
  groups: readonly GroupId[],
  count: number,
  random: Random,
  corpus: readonly Snippet[] = CORPUS,
): Task[] {
  const working = workingGroups(groups);
  if (working.length === 0) throw new NoTaskError();
  const maker = new TaskMaker(groups, random);
  const focus = new FocusCycle(working, random);
  for (const snippet of shuffle(random, fittingSnippets(working, corpus))) {
    let place: Place = {
      snippet,
      lines: snippet.lines,
      cursor: randomStart(snippet.lines, random),
    };
    const used = new Set<string>([`${place.cursor.line}:${place.cursor.col}`]);
    const tasks: Task[] = [];
    while (tasks.length < count) {
      const task = maker.make(place, focus.next(), used);
      if (!task) break;
      tasks.push(task);
      // An edit moves the text under the cells used so far.
      if (task.kind === "edit") used.clear();
      used.add(`${task.end.line}:${task.end.col}`);
      place = { ...place, ...after(task) };
    }
    if (tasks.length === count) return tasks;
  }
  throw new NoTaskError();
}
