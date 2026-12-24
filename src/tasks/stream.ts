/**
 * The task stream: move, select and edit tasks for the selected groups, one
 * group's turn after another. Movement groups make move tasks, the visual
 * groups select tasks and edits made through a selection, and the others
 * edit tasks. Edits change the text the following tasks work on. The text
 * switches every few tasks.
 *
 * Each task starts where the last one's hint ends, so the stream can run
 * ahead of the person typing.
 */
import { CORPUS, type Snippet } from "@/content/corpus";
import { LONG_CORPUS } from "@/content/long";
import { snippetLanguage } from "@/content/snippets";
import {
  allowedCommands,
  flavorGroups,
  group,
  type GroupId,
} from "@/skills/catalog";
import type { TextCache } from "@/solver/cache";
import {
  EditSolver,
  movementCache,
  moveStep,
  type EditPlan,
  type PlanStep,
} from "@/solver/edit";
import {
  movementCommands,
  placedCursor,
  solveMove,
  type MovementSolver,
} from "@/solver/movement";
import { SelectionSolver } from "@/solver/selection";
import {
  createState,
  step,
  type EditorOptions,
  type Flavor,
  type NormalCommand,
  type Position,
} from "@/vim";
import { EditMaker, OPERATOR_GROUPS, idleGroups, isMovement } from "./edit";
import {
  FocusCycle,
  MAX_KEYS,
  TASKS_PER_TEXT,
  fittingSnippets,
  pickTarget,
  practiceOptions,
  randomStart,
} from "./movement";
import { pick, shuffle, type Random } from "./random";
import {
  NoTaskError,
  targetLines,
  type Task,
  type TaskStart,
  type TripTask,
} from "./task";
import { MacroMaker } from "./macro";
import { RegisterMaker } from "./registers";
import { TripMaker } from "./trip";
import { VisualMaker, normalCursor } from "./visual";

/**
 * Where the stream is: a text, as edited so far, the cursor on it and the
 * first line in the window.
 */
interface Place {
  readonly snippet: Snippet;
  readonly lines: readonly string[];
  readonly cursor: Position;
  readonly topline: number;
}

/** A text as the stream comes to it, with the cursor somewhere on it. */
function arrive(snippet: Snippet, random: Random, flavor: Flavor): Place {
  const cursor = randomStart(snippet.lines, random);
  const options = practiceOptions(flavor, snippet.language);
  const state = createState(snippet.lines, cursor, options);
  return { snippet, lines: snippet.lines, cursor, topline: state.view.topline };
}

/**
 * The groups that make tasks: the selected ones the flavor has, minus any
 * left idle.
 */
export function workingGroups(
  groups: readonly GroupId[],
  flavor: Flavor = "neovim",
): GroupId[] {
  for (const g of groups) group(g);
  const usable = flavorGroups(groups, flavor);
  const idle = idleGroups(usable);
  return usable.filter((g) => !idle.includes(g));
}

/**
 * The texts tasks are made on: long ones that scroll when the screen
 * commands are practiced, for every group's tasks then, and otherwise short
 * ones the window shows whole.
 */
function corpusFor(working: readonly GroupId[]): readonly Snippet[] {
  return working.includes("screen-scrolling") ? LONG_CORPUS : CORPUS;
}

interface Solvers {
  readonly edits: EditSolver;
  readonly selections: SelectionSolver;
}

let shared: {
  readonly key: string;
  readonly solvers: Map<string, Solvers>;
  /**
   * Movement solvers by the commands they use, shared by the languages:
   * movement does not depend on how a language comments.
   */
  readonly movers: Map<string, TextCache<MovementSolver>>;
} | null = null;

/** The shared movement cache for a set of allowed commands. */
function sharedMovers(
  allowed: ReadonlySet<NormalCommand>,
  options: EditorOptions,
): TextCache<MovementSolver> {
  if (!shared) throw new Error("No solvers yet");
  const key = movementCommands(allowed).sort().join(",");
  let movers = shared.movers.get(key);
  if (!movers) {
    movers = movementCache(allowed, options);
    shared.movers.set(key, movers);
  }
  return movers;
}

/**
 * The solvers for a set of groups, in one flavor, for texts of one
 * language. Kept between streams, so the next test with the same skills,
 * and re-solves, reuse what they learned of each text.
 */
function solversFor(
  groups: readonly GroupId[],
  flavor: Flavor,
  language: string,
): Solvers {
  const usable = flavorGroups(groups, flavor);
  const key = `${flavor}:${[...usable].sort().join(",")}`;
  if (shared?.key !== key)
    shared = { key, solvers: new Map(), movers: new Map() };
  const options = practiceOptions(flavor, language);
  // Texts of languages that comment alike share solvers.
  const found = shared.solvers.get(options.commentstring);
  if (found) return found;
  const allowed = allowedCommands(usable);
  const edits = new EditSolver(
    allowed,
    options,
    sharedMovers(allowed, options),
  );
  const selections = new SelectionSolver(edits, allowed, options);
  const solvers = { edits, selections };
  shared.solvers.set(options.commentstring, solvers);
  return solvers;
}

/** The task makers for texts of one language. */
interface Makers {
  readonly solver: EditSolver;
  readonly edits: EditMaker;
  readonly visual: VisualMaker;
  readonly trips: TripMaker;
  readonly macros: MacroMaker;
  /** Named register tasks, checked against plans without them. */
  readonly registers: RegisterMaker;
  /** Insert-mode put tasks, checked against plans without `<C-r>`. */
  readonly insertPuts: RegisterMaker;
}

/** A solver for the same groups but one, for plans without it. */
function solverWithout(
  groups: readonly GroupId[],
  without: GroupId,
  options: EditorOptions,
): EditSolver {
  const allowed = allowedCommands(groups.filter((g) => g !== without));
  return new EditSolver(allowed, options, sharedMovers(allowed, options));
}

/** Makes one task at a place, trying the groups in turn order. */
class TaskMaker {
  private readonly groups: readonly GroupId[];
  private readonly makers = new Map<string, Makers>();
  /** An operator can take the text objects, rather than a selection. */
  private readonly operator: boolean;

  constructor(
    groups: readonly GroupId[],
    private readonly random: Random,
    private readonly flavor: Flavor,
  ) {
    this.groups = flavorGroups(groups, flavor);
    this.operator = OPERATOR_GROUPS.some((g) => this.groups.includes(g));
  }

  private makersFor(language: string): Makers {
    const { edits, selections } = solversFor(
      this.groups,
      this.flavor,
      language,
    );
    const key = edits.options?.commentstring ?? "";
    let makers = this.makers.get(key);
    if (!makers) {
      const allowed = allowedCommands(this.groups);
      makers = {
        solver: edits,
        edits: new EditMaker(this.groups, edits, this.random),
        visual: new VisualMaker(this.groups, selections, this.random),
        trips: new TripMaker(allowed, selections.options, this.random),
        macros: new MacroMaker(allowed, edits, this.random),
        registers: new RegisterMaker(
          allowed,
          edits,
          solverWithout(this.groups, "named-registers", selections.options),
          this.random,
        ),
        insertPuts: new RegisterMaker(
          allowed,
          edits,
          solverWithout(this.groups, "insert-put", selections.options),
          this.random,
        ),
      };
      this.makers.set(key, makers);
    }
    return makers;
  }

  private isVisual(id: GroupId): boolean {
    const { category } = group(id);
    return (
      category === "visual" || (category === "text-objects" && !this.operator)
    );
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
    const { snippet, lines, cursor, topline } = place;
    const makers = this.makersFor(snippet.language);
    const moves = order.filter(isMovement);
    for (const focus of order) {
      const common = { snippetId: snippet.id, lines, start: cursor, topline };
      const built =
        focus === "macros" || focus === "neovim-mappings"
          ? () => makers.macros.make(snippet, lines, cursor)
          : focus === "named-registers"
            ? () => makers.registers.registers(lines, cursor)
            : focus === "insert-put"
              ? () => makers.insertPuts.insertPut(snippet, lines, cursor)
              : null;
      if (built) {
        const task = built();
        if (task) return { ...common, ...task };
        continue;
      }
      if (focus === "marks-jumplist") {
        const trip = makers.trips.make(makers.solver.movement(lines), lines, {
          ...cursor,
          topline,
        });
        if (trip) return { ...common, ...trip };
        continue;
      }
      if (isMovement(focus)) {
        // Move tasks favor the focus, then the other movement groups.
        const found = pickTarget(
          makers.solver.movement(lines),
          lines,
          { ...cursor, topline },
          [focus, ...moves.filter((g) => g !== focus)],
          used,
          this.random,
        );
        if (found) return { ...common, ...found };
        continue;
      }
      const maker = this.isVisual(focus) ? makers.visual : makers.edits;
      const task = maker.make(snippet, lines, cursor, focus);
      if (task) return { ...common, ...task };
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
    private readonly flavor: Flavor = "neovim",
  ) {
    const working = workingGroups(groups, flavor);
    if (working.length === 0) throw new NoTaskError();
    this.maker = new TaskMaker(groups, random, flavor);
    this.focus = new FocusCycle(working, random);
    this.snippets = fittingSnippets(working, corpusFor(working));
  }

  private switchText(): Place {
    const current = this.place?.snippet;
    const others = this.snippets.filter((s) => s !== current);
    const snippet = pick(
      this.random,
      others.length > 0 ? others : this.snippets,
    );
    this.onText = 0;
    return arrive(snippet, this.random, this.flavor);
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
      this.place = { ...this.place, ...after(task, this.flavor) };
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
  from: TaskStart,
  flavor: Flavor = "neovim",
): Resolved | null {
  const { edits, selections } = solversFor(
    groups,
    flavor,
    snippetLanguage(task.snippetId),
  );
  const movement = edits.movement(task.lines);
  const cursor = placedCursor(from.line, from.col);
  if (task.kind === "trip") return resolveTrip(movement, task, from, flavor);
  if (task.kind === "move") {
    const windowed = placedCursor(from.line, from.col, from.topline);
    const plan = solveMove(movement, windowed, task.target, MAX_KEYS + 4);
    if (!plan) return null;
    return {
      hint: plan.steps.map(moveStep),
      optimal: plan.keystrokes,
      groups: [...new Set(plan.steps.map((s) => s.group))],
      end: task.target,
    };
  }
  if (task.kind === "edit" && task.fixed) {
    // A built hint: the way to where its built part starts, then that.
    const { anchor, steps } = task.fixed;
    const way = solveMove(movement, cursor, anchor, MAX_KEYS + 4);
    if (!way) return null;
    const hint = [...way.steps.map(moveStep), ...steps];
    return {
      hint,
      optimal: hint.reduce((n, s) => n + s.keys.length, 0),
      groups: [...new Set(hint.flatMap((s) => s.groups))],
      end: task.end,
    };
  }
  // Going to the planned start and typing the hint is one way; the best
  // is no longer than that.
  const back = solveMove(movement, cursor, task.start, MAX_KEYS);
  const maxKeys = (back?.keystrokes ?? MAX_KEYS) + task.optimal;
  let plan: EditPlan | null;
  if (task.kind === "select") {
    plan = selections.select(
      task.lines,
      { cursor, selection: null },
      { selection: task.target, accepts: "exact" },
      { maxKeys },
    );
  } else if (task.visual) {
    plan = selections.change(task.lines, cursor, task.visual, task.target, {
      maxKeys,
    });
  } else {
    if (task.shape === "fixed") return null;
    plan = edits.solve(edits.startState(task.lines, cursor), task.target, {
      maxKeys,
      shape: task.shape,
      maxEdits: task.edits,
    });
  }
  if (!plan) return null;
  return {
    hint: plan.steps,
    optimal: plan.keystrokes,
    groups: [...new Set(plan.steps.flatMap((s) => s.groups))],
    end: normalCursor(targetLines(task), plan.end),
  };
}

/**
 * A trip solved again from `from`: the best way to each target in turn.
 * Marks no longer help, as the way back leads to where the trip was made
 * to start rather than to where it did.
 */
function resolveTrip(
  movement: MovementSolver,
  task: TripTask,
  from: TaskStart,
  flavor: Flavor,
): Resolved | null {
  const options = practiceOptions(flavor, snippetLanguage(task.snippetId));
  let state = createState(task.lines, from, options, from.topline);
  const steps: PlanStep[] = [];
  for (const target of task.targets) {
    const { line, col } = state.cursor;
    const plan = solveMove(
      movement,
      placedCursor(line, col, state.view.topline),
      target,
      MAX_KEYS + 4,
    );
    if (!plan) return null;
    for (const s of plan.steps) {
      steps.push(moveStep(s));
      for (const key of s.keys) state = step(state, key).state;
    }
  }
  return {
    hint: steps,
    optimal: steps.reduce((n, s) => n + s.keys.length, 0),
    groups: [...new Set(steps.flatMap((s) => s.groups))],
    end: task.targets[task.targets.length - 1] ?? task.end,
  };
}

/**
 * The text, cursor and window a task leaves when solved as its hint does.
 * The window is where the hint, typed, leaves it.
 */
function after(
  task: Task,
  flavor: Flavor,
): {
  lines: readonly string[];
  cursor: Position;
  topline: number;
} {
  const options = practiceOptions(flavor, snippetLanguage(task.snippetId));
  let state = createState(task.lines, task.start, options, task.topline);
  for (const s of task.hint)
    for (const key of s.keys) state = step(state, key).state;
  return {
    lines: targetLines(task),
    cursor: task.end,
    topline: state.view.topline,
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
  flavor: Flavor = "neovim",
): Task[] {
  const working = workingGroups(groups, flavor);
  if (working.length === 0) throw new NoTaskError();
  const maker = new TaskMaker(groups, random, flavor);
  const focus = new FocusCycle(working, random);
  const texts = fittingSnippets(working, corpusFor(working));
  for (const snippet of shuffle(random, texts)) {
    let place = arrive(snippet, random, flavor);
    const used = new Set<string>([`${place.cursor.line}:${place.cursor.col}`]);
    const tasks: Task[] = [];
    while (tasks.length < count) {
      const task = maker.make(place, focus.next(), used);
      if (!task) break;
      tasks.push(task);
      // An edit moves the text under the cells used so far.
      if (task.kind === "edit") used.clear();
      used.add(`${task.end.line}:${task.end.col}`);
      place = { ...place, ...after(task, flavor) };
    }
    if (tasks.length === count) return tasks;
  }
  throw new NoTaskError();
}
