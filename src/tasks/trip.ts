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
import { COMMANDS, type GroupId } from "@/skills/catalog";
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
import { MAX_KEYS, MIN_KEYS } from "./movement";
import { pick, shuffle, type Random } from "./random";
import type { TaskStart, TripTask } from "./task";

/** A trip, apart from the text it is on. */
export type TripCandidate = Omit<
  TripTask,
  "snippetId" | "lines" | "start" | "topline"
>;

const GROUP: GroupId = "marks-jumplist";
/** Far cells tried for each trip. */
const TRIES = 12;
/** How far the far cell is, in lines, at least. */
const MIN_LINES = 2;

/** One way to come back, with what it needs typed before leaving. */
interface Return {
  /** Keys typed at the start, before the way out (`ma`). */
  readonly before: readonly Key[];
  readonly back: readonly Key[];
}

/** The ways back marks and the jumplist give, cheapest first. */
const RETURNS: readonly Return[] = [
  { before: [], back: ["<C-o>"] },
  { before: [], back: ["`", "`"] },
  { before: [], back: ["'", "'"] },
  { before: ["m", "a"], back: ["`", "a"] },
  { before: ["m", "a"], back: ["'", "a"] },
];

/** The ways out again, from where a return leaves the cursor. */
const FORWARDS: readonly (readonly Key[])[] = [["<Tab>"], ["`", "`"]];

/** The command each mark key sequence runs, to check it is selected. */
function commandOf(keys: readonly Key[]): NormalCommand {
  const first = keys[0] ?? "";
  return first as NormalCommand;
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

/** Makes round trips for one set of selected commands. */
export class TripMaker {
  constructor(
    private readonly allowed: ReadonlySet<NormalCommand>,
    private readonly options: EditorOptions,
    private readonly random: Random,
  ) {}

  private allows(keys: readonly Key[]): boolean {
    const command = commandOf(keys);
    return this.allowed.has(command) && COMMANDS[command].group === GROUP;
  }

  /** A trip from `start`, or null when no far cell makes one here. */
  make(
    solver: MovementSolver,
    lines: readonly string[],
    start: TaskStart,
  ): TripCandidate | null {
    if (!RETURNS.some((r) => this.allows(r.back))) return null;
    const from = placedCursor(start.line, start.col, start.topline);
    const reached = solver.explore(from, MAX_KEYS);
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
      const trip = this.tripTo(solver, begin, out, target, home);
      if (trip) return trip;
    }
    return null;
  }

  /**
   * The trip out to `target` along `out` and back home, and maybe out
   * again, or null when marks give no shorter way back.
   */
  private tripTo(
    solver: MovementSolver,
    begin: EditorState,
    out: readonly PlanStep[],
    target: Position,
    home: Position,
  ): TripCandidate | null {
    const outKeys = out.flatMap((s) => s.keys);
    const there = typeKeys(begin, outKeys);
    if (!at(there, target)) return null;
    // The way back without marks, for the return to beat.
    const plain = solveMove(
      solver,
      placedCursor(target.line, target.col, there.view.topline),
      home,
      MAX_KEYS,
    );
    const plainKeys = plain?.keystrokes ?? Infinity;
    let best: { ret: Return; state: EditorState } | null = null;
    for (const ret of RETURNS) {
      if (!this.allows(ret.back)) continue;
      if (ret.before.length > 0 && !this.allows(ret.before)) continue;
      const cost = ret.before.length + ret.back.length;
      if (best && best.ret.before.length + best.ret.back.length <= cost)
        continue;
      if (cost >= plainKeys) continue;
      const state = typeKeys(begin, [...ret.before, ...outKeys, ...ret.back]);
      if (at(state, home)) best = { ret, state };
    }
    if (!best) return null;
    const { ret, state: back } = best;
    const steps: PlanStep[] = [];
    if (ret.before.length > 0)
      steps.push({ keys: ret.before, groups: [GROUP] });
    steps.push(...out, { keys: ret.back, groups: [GROUP] });
    const targets: Position[] = [target, home];
    // Now and then out again, when the jumplist makes that shorter too.
    if (this.random() < 0.5) {
      const forward = this.forward(back, target, keyCount(out));
      if (forward) {
        steps.push({ keys: forward, groups: [GROUP] });
        targets.push(target);
      }
    }
    const end = targets[targets.length - 1] ?? home;
    return {
      kind: "trip",
      targets,
      hint: steps,
      optimal: keyCount(steps),
      groups: [...new Set(steps.flatMap((s) => s.groups))],
      end,
    };
  }

  /** The shortest way from `back` out to `target` again, or null. */
  private forward(
    back: EditorState,
    target: Position,
    outKeys: number,
  ): readonly Key[] | null {
    const ways = FORWARDS.filter(
      (keys) => this.allows(keys) && keys.length < outKeys,
    );
    const working = ways.filter((keys) => at(typeKeys(back, keys), target));
    if (working.length === 0) return null;
    const shortest = Math.min(...working.map((k) => k.length));
    return pick(
      this.random,
      working.filter((k) => k.length === shortest),
    );
  }
}
