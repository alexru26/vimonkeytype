/**
 * Move-to-target tasks. Each task asks for the cursor to reach a target
 * cell, chosen so that its fewest-keystroke solution takes `MIN_KEYS` to
 * `mostKeys` keys and uses the skill group whose turn it is.
 *
 * Every task starts from a placed cursor (no remembered column or search),
 * so tasks can be made ahead of time and the hint is right whatever path
 * the user took.
 */
import { MAX_LINES, commentstring } from "@/content/snippet";
import type { GroupId } from "@/skills/catalog";
import { moveStep } from "@/solver/edit";
import {
  bestByPosition,
  type MovementSolver,
  placedCursor,
  planTo,
  type ReachedStates,
} from "@/solver/movement";
import {
  flavorOptions,
  type EditorOptions,
  type Flavor,
  type Position,
} from "@/vim";
import { pick, pickWeighted, shuffle, type Random } from "./random";
import type { MoveTask, TaskStart } from "./task";

/**
 * The practice editor's options: the flavor's, indenting with four spaces,
 * and commenting as the text's language does. It has nvim-surround only when
 * surrounds are practiced, as the plugin takes over keys such as Visual `S`.
 */
export function practiceOptions(
  flavor: Flavor = "neovim",
  language = "",
  groups: readonly GroupId[] = [],
): EditorOptions {
  return flavorOptions({
    flavor,
    tabstop: 4,
    shiftwidth: 4,
    expandtab: true,
    commentstring: commentstring(language),
    surround: flavor === "neovim" && groups.includes("surround"),
  });
}

export const PRACTICE_OPTIONS: EditorOptions = practiceOptions();

export const MIN_KEYS = 2;
/** The longest move task. */
export const MAX_KEYS = 8;
/**
 * The longest on a long text. With skills that need one, nearly every cell is
 * closer, and following longer paths there takes many seconds.
 */
const MAX_KEYS_LONG = 6;

/** The longest move task on a text. */
export function mostKeys(lines: readonly string[]): number {
  return lines.length > MAX_LINES ? MAX_KEYS_LONG : MAX_KEYS;
}

/** Tasks on one text before the stream moves to another. */
export const TASKS_PER_TEXT = 5;

/** How often each optimal length is picked: mostly short hops. */
export const LENGTH_WEIGHTS: ReadonlyMap<number, number> = new Map([
  [2, 20],
  [3, 22],
  [4, 20],
  [5, 14],
  [6, 11],
  [7, 7],
  [8, 6],
]);

/** A move task, apart from the text it is on. */
export type MoveCandidate = Omit<
  MoveTask,
  "snippetId" | "language" | "lines" | "start" | "topline"
>;

/** Every length up to `most` once, in an order drawn by weight. */
function drawnLengths(random: Random, most: number): number[] {
  const left = new Map([...LENGTH_WEIGHTS].filter(([n]) => n <= most));
  const order: number[] = [];
  while (left.size > 0) {
    const length = pickWeighted(random, left);
    left.delete(length);
    order.push(length);
  }
  return order;
}

/**
 * Picks a target from `start` on one text, or null when no cell is as far as a
 * task may ask for with these skills.
 *
 * The length is drawn before looking for targets, and drawn again when there
 * are none that long. That gives each length the odds it would have among
 * the lengths there are, without following every path of 8 keys to find a
 * target 3 keys away, which takes seconds on a long text.
 */
export function pickTarget(
  solver: MovementSolver,
  lines: readonly string[],
  start: TaskStart,
  focusOrder: readonly GroupId[],
  exclude: ReadonlySet<string>,
  random: Random,
): MoveCandidate | null {
  const from = placedCursor(start.line, start.col, start.topline);
  let reached: { keys: number; states: ReachedStates } | null = null;
  const byLength = new Map<number, MoveCandidate[]>();
  const targets = (length: number): readonly MoveCandidate[] => {
    let found = byLength.get(length);
    if (!found) {
      if (!reached || reached.keys < length)
        reached = { keys: length, states: solver.explore(from, length) };
      found = targetsAt(reached.states, lines, length, exclude);
      byLength.set(length, found);
    }
    return found;
  };
  // The first group in turn that some target exercises, or else any target.
  for (const focus of [...focusOrder, null]) {
    for (const length of drawnLengths(random, mostKeys(lines))) {
      const focused = targets(length).filter(
        (c) => focus === null || c.groups.includes(focus),
      );
      if (focused.length > 0) return pick(random, focused);
    }
  }
  return null;
}

/** The targets whose best way there takes exactly `length` keys. */
function targetsAt(
  reached: ReachedStates,
  lines: readonly string[],
  length: number,
  exclude: ReadonlySet<string>,
): MoveCandidate[] {
  const found: MoveCandidate[] = [];
  for (const [pos, id] of bestByPosition(reached)) {
    const node = reached.get(id);
    if (node?.keystrokes !== length || exclude.has(pos)) continue;
    const { line, col } = node.state;
    // A highlighted blank between words is hard to see; empty lines are fine.
    if ((lines[line] ?? "").charAt(col) === " ") continue;
    const plan = planTo(reached, id);
    found.push({
      kind: "move",
      target: { line, col },
      end: { line, col },
      hint: plan.steps.map(moveStep),
      optimal: plan.keystrokes,
      groups: [...new Set(plan.steps.map((s) => s.group))],
    });
  }
  return found;
}

/**
 * A random non-blank cell to start a text from, on a line that `fits` when
 * there is one.
 */
export function randomStart(
  lines: readonly string[],
  random: Random,
  fits: (line: string) => boolean = () => true,
): Position {
  const cells: Position[] = [];
  lines.forEach((text, line) => {
    for (let col = 0; col < text.length; col++) {
      if (text.charAt(col) !== " ") cells.push({ line, col });
    }
  });
  const fitting = cells.filter(({ line }) => fits(lines[line] ?? ""));
  const from = fitting.length > 0 ? fitting : cells;
  return from.length > 0 ? pick(random, from) : { line: 0, col: 0 };
}

/** Cycles through the selected groups in a shuffled order. */
export class FocusCycle {
  private order: GroupId[] = [];

  constructor(
    private readonly groups: readonly GroupId[],
    private readonly random: Random,
  ) {}

  /** The groups whose turns are the next `count`, without taking them. */
  upcoming(count: number): GroupId[] {
    while (this.order.length < count && this.groups.length > 0)
      this.order.push(...shuffle(this.random, this.groups));
    return this.order.slice(0, count);
  }

  /** The groups in turn order, starting with the one whose turn it is. */
  next(): GroupId[] {
    this.upcoming(1);
    const first = this.order.shift();
    return first === undefined
      ? [...this.groups]
      : [first, ...this.groups.filter((g) => g !== first)];
  }
}
