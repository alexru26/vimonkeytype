/**
 * Round trips, for marks and the jumplist: go to a far cell, then back to
 * where the task started, and sometimes out to the far cell again. The
 * targets are numbered in the order to visit them.
 *
 * The way out is the movement solver's best. The way back is the shortest
 * of the returns marks give, tried in the engine: `<C-o>`, ``` `` ``` or
 * `''` after a jump, or `` `a `` and `'a` with a mark set before leaving.
 * A trip is only made when that return is shorter than any without marks,
 * so the hint always practices them.
 */
import type { GroupId } from "@/skills/catalog";
import { moveStep, type PlanStep } from "@/solver/edit";
import {
  bestByPosition,
  placedCursor,
  planTo,
  solveMove,
  type MovementSolver,
} from "@/solver/movement";
import {
  createState,
  step,
  type EditorOptions,
  type EditorState,
  type Key,
  type NormalCommand,
  type Position,
} from "@/vim";
import { MAX_KEYS, MIN_KEYS, mostKeys } from "./movement";
import { shuffle, type Random } from "./random";
import type { TaskStart, TripTask } from "./task";

/** A trip, apart from the text it is on. */
export type TripCandidate = Omit<
  TripTask,
  "snippetId" | "language" | "lines" | "start" | "topline"
>;

const GROUP: GroupId = "marks-jumplist";
/** Far cells tried for each trip. */
const TRIES = 12;
/**
 * How many keys the way out may take at first. Only when no trip is that
 * close may it take as many as a move task, since a trip is about the way
 * back, and following every longer path takes seconds on a long text.
 */
const OUT_KEYS = 4;
/** How far the far cell is, in lines, at least. */
const MIN_LINES = 2;

/** One way back to where a leg began, with what to type before that leg. */
interface Return {
  /** Keys typed before leaving (`ma`). */
  readonly before: readonly Key[];
  readonly back: readonly Key[];
}

/** The ways back marks and the jumplist give, cheapest first. */
const RETURNS: readonly Return[] = [
  { before: [], back: ["<C-o>"] },
  { before: [], back: ["<Tab>"] },
  { before: [], back: ["`", "`"] },
  { before: [], back: ["'", "'"] },
  { before: ["m", "a"], back: ["`", "a"] },
  { before: ["m", "a"], back: ["'", "a"] },
];

/** The way to one target of a trip, typed from the editor `begin`. */
export interface Leg {
  readonly begin: EditorState;
  readonly steps: readonly PlanStep[];
  readonly end: EditorState;
}

/** Whether the command `keys` start, if any, is selected. */
function allows(
  allowed: ReadonlySet<NormalCommand>,
  keys: readonly Key[],
): boolean {
  const [command] = keys;
  return command === undefined || allowed.has(command as NormalCommand);
}

function typeKeys(state: EditorState, keys: readonly Key[]): EditorState {
  return keys.reduce((s, key) => step(s, key).state, state);
}

function at(state: EditorState, target: Position): boolean {
  return (
    state.mode === "normal" &&
    state.pending.length === 0 &&
    state.cursor.line === target.line &&
    state.cursor.col === target.col
  );
}

function keyCount(steps: readonly PlanStep[]): number {
  return steps.reduce((n, s) => n + s.keys.length, 0);
}

function legFrom(begin: EditorState, steps: readonly PlanStep[]): Leg {
  const keys = steps.flatMap((s) => s.keys);
  return { begin, steps, end: typeKeys(begin, keys) };
}

function usesMarks(leg: Leg | undefined): boolean {
  return leg?.steps.some((s) => s.groups.includes(GROUP)) ?? false;
}

/**
 * The shortest way marks give from the end of the leg `out` to `target`:
 * `out`, setting a mark first if need be, and the leg to `target`, with the
 * keys this adds. Null when there is none.
 */
function returnLeg(
  allowed: ReadonlySet<NormalCommand>,
  out: Leg,
  target: Position,
): { readonly legs: readonly [Leg, Leg]; readonly keys: number } | null {
  let best: ReturnType<typeof returnLeg> = null;
  for (const { before, back } of RETURNS) {
    const keys = before.length + back.length;
    if (best && keys >= best.keys) continue;
    if (!allows(allowed, before) || !allows(allowed, back)) continue;
    const marked =
      before.length > 0
        ? legFrom(out.begin, [{ keys: before, groups: [GROUP] }, ...out.steps])
        : out;
    if (!at(marked.end, out.end.cursor)) continue;
    const leg = legFrom(marked.end, [{ keys: back, groups: [GROUP] }]);
    if (!at(leg.end, target)) continue;
    best = { legs: [marked, leg], keys };
  }
  return best;
}

/**
 * `legs`, typed from `begin`, with the shortest way on to `target` added: a
 * return marks give when that is shorter than any way without them. Null
 * when no way fits in `maxKeys`.
 */
export function addLeg(
  solver: MovementSolver,
  allowed: ReadonlySet<NormalCommand>,
  begin: EditorState,
  legs: readonly Leg[],
  target: Position,
  maxKeys: number,
): readonly Leg[] | null {
  const last = legs.at(-1);
  const from = last?.end ?? begin;
  const { cursor, curswant, setCurswant, lastFind, view } = from;
  const back = last && returnLeg(allowed, last, target);
  // Moving there only has to match the way marks give, which is short. The
  // smaller limit finds a way as good, though ties can go another way.
  const plain = solveMove(
    solver,
    { ...cursor, curswant, setCurswant, lastFind, topline: view.topline },
    target,
    back ? Math.min(back.keys, maxKeys) : maxKeys,
  );
  if (back && !plain) return [...legs.slice(0, -1), ...back.legs];
  if (!plain) return null;
  const leg = legFrom(from, plain.steps.map(moveStep));
  return at(leg.end, target) ? [...legs, leg] : null;
}

/** Makes round trips for one set of selected commands. */
export class TripMaker {
  constructor(
    private readonly allowed: ReadonlySet<NormalCommand>,
    private readonly options: EditorOptions,
    private readonly random: Random,
  ) {}

  /** A trip from `start`, or null when no far cell makes one here. */
  make(
    solver: MovementSolver,
    lines: readonly string[],
    start: TaskStart,
  ): TripCandidate | null {
    if (!RETURNS.some((r) => allows(this.allowed, r.back))) return null;
    for (const keys of [OUT_KEYS, mostKeys(lines)]) {
      const trip = this.within(keys, solver, lines, start);
      if (trip) return trip;
    }
    return null;
  }

  /** A trip whose way out takes at most `keys` keys, or null. */
  private within(
    keys: number,
    solver: MovementSolver,
    lines: readonly string[],
    start: TaskStart,
  ): TripCandidate | null {
    const from = placedCursor(start.line, start.col, start.topline);
    const reached = solver.explore(from, keys);
    const far: number[] = [];
    for (const id of bestByPosition(reached).values()) {
      const node = reached.get(id);
      if (!node || node.keystrokes < MIN_KEYS) continue;
      const { line, col } = node.state;
      if (Math.abs(line - start.line) < MIN_LINES) continue;
      if ((lines[line] ?? "").charAt(col) === " ") continue;
      far.push(id);
    }
    const home: Position = { line: start.line, col: start.col };
    const begin = createState(lines, home, this.options, start.topline);
    for (const id of shuffle(this.random, far).slice(0, TRIES)) {
      const out = planTo(reached, id).steps.map(moveStep);
      const node = reached.get(id);
      if (!node) continue;
      const target: Position = { line: node.state.line, col: node.state.col };
      const leg = legFrom(begin, out);
      if (!at(leg.end, target)) continue;
      const trip = this.tripAlong(solver, leg, target, home);
      if (trip) return trip;
    }
    return null;
  }

  /**
   * The trip out to `target` along `out` and back home, and maybe out
   * again, or null when marks give no shorter way back.
   */
  private tripAlong(
    solver: MovementSolver,
    out: Leg,
    target: Position,
    home: Position,
  ): TripCandidate | null {
    const add = (legs: readonly Leg[], to: Position) =>
      addLeg(solver, this.allowed, out.begin, legs, to, MAX_KEYS);
    let legs = add([out], home);
    if (!legs || !usesMarks(legs.at(-1))) return null;
    const targets: Position[] = [target, home];
    // Now and then out again, when marks make that shorter too.
    if (this.random() < 0.5) {
      const again = add(legs, target);
      if (again && usesMarks(again.at(-1))) {
        legs = again;
        targets.push(target);
      }
    }
    const steps = legs.flatMap((leg) => leg.steps);
    return {
      kind: "trip",
      targets,
      hint: steps,
      optimal: keyCount(steps),
      groups: [...new Set(steps.flatMap((s) => s.groups))],
      end: targets.at(-1) ?? home,
    };
  }
}
