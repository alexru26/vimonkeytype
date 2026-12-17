/**
 * The movement solver: the fewest keystrokes from one cursor position to
 * every other, using only the allowed commands.
 *
 * It is Dijkstra over cursor states. A state is the cursor plus what later
 * motions remember: the desired column for `j`, `k`, `G` and `gg`, and
 * the last `f`/`t` search for `;` and `,`. Every edge is one complete command
 * with its count, worked out by running the real engine, so the solver can
 * never disagree with what the keys do.
 *
 * Ties between solutions of the same length go to the one with fewer
 * commands, then to the lower total preference rank (see `COMMANDS`).
 *
 * Two things keep it fast. A count that repeats one step (`3w`, `5j`) is a
 * walk along cached single steps. And a state that remembers a search is
 * dropped when the same cursor without one is reached cheaply enough: the
 * first `;` or `,` after it can be retyped as the search itself for one key
 * more (two for `t` and `T`, whose `;` skips an adjacent match like `2t`
 * does), so remembering never pays off by more than that.
 */
import { COMMANDS, hintCountLimit, type GroupId } from "@/skills/catalog";
import {
  MOTIONS,
  type EditorOptions,
  type Key,
  type NormalCommand,
} from "@/vim";
import { Editor, createState } from "@/vim/editor";
import { searchChar, type LastFind } from "@/vim/motions";
import { runNormal } from "@/vim/normal";
import { runVisual } from "@/vim/visual";
import type { MotionCommand, ParsedCommand } from "@/vim/commands";
import { charAt, nextCol } from "@/vim/text";

/** A cursor and the state movement commands carry between each other. */
export interface CursorState {
  readonly line: number;
  readonly col: number;
  readonly curswant: number;
  /** The desired column follows the cursor on the next command. */
  readonly setCurswant: boolean;
  readonly lastFind: LastFind | null;
}

/** One complete command of a solution. */
export interface MoveStep {
  readonly command: NormalCommand;
  /** The typed count, 0 for none. */
  readonly count0: number;
  /** The character argument of `f`, `F`, `t` and `T`. */
  readonly char?: string;
  /** The keys that type it, such as `["1", "2", "j"]`. */
  readonly keys: readonly Key[];
  readonly group: GroupId;
}

export interface MovePlan {
  readonly keystrokes: number;
  readonly steps: readonly MoveStep[];
  /** The cursor state the plan ends in. */
  readonly end: CursorState;
}

/** A cursor state as a task starts it: placed, with nothing remembered. */
export function placedCursor(line: number, col: number): CursorState {
  return { line, col, curswant: 0, setCurswant: true, lastFind: null };
}

/**
 * Commands whose count repeats one step, so `3w` is `w` from where `2w`
 * ends. Not `(`, `)`, `{` and `}`: a count past the last sentence or
 * paragraph fails without moving, while repeating the key does move.
 */
const ITERATED = new Set<NormalCommand>([
  "h",
  "j",
  "k",
  "l",
  "+",
  "-",
  "w",
  "b",
  "e",
  "ge",
  "W",
  "B",
  "E",
  "gE",
]);
const ITERATED_INDEX = [...ITERATED];
const WANT_READERS = new Set<NormalCommand>(["j", "k", "G", "gg"]);
const FIND_COMMANDS = new Set<NormalCommand>(["f", "F", "t", "T"]);
const REPEAT_FIND = new Set<NormalCommand>([";", ","]);
const NO_EDGES: readonly Edge[] = [];
/** Far beyond any useful count; a guard against endless loops. */
const MAX_COUNT = 9999;
const MOTION_SET = new Set<NormalCommand>(MOTIONS);

/** Keystrokes dominate, then command count, then rank (each below 1000). */
export const KEY_WEIGHT = 1_000_000;
export const COMMAND_WEIGHT = 1_000;
/** Bits of a state id that hold the remembered search. */
const FIND_SLOTS = 4096;
/** Room for each of a column and a desired column in a base state's key. */
const WANT_SLOTS = 8192;

function commandKeys(command: NormalCommand): Key[] {
  return command.length === 2 && command.startsWith("g")
    ? ["g", command.charAt(1)]
    : [command];
}

/**
 * The largest count whose digits fit in `keys` keys. A count of one is
 * typed as no count at all.
 */
function countFits(keys: number): number {
  return keys <= 0 ? 1 : 10 ** keys - 1;
}

function stepFor(parsed: ParsedCommand): MoveStep {
  const keys: Key[] = [];
  if (parsed.count0 > 0) keys.push(...String(parsed.count0));
  keys.push(...commandKeys(parsed.command));
  if (parsed.char !== undefined) keys.push(parsed.char);
  const group = COMMANDS[parsed.command].group;
  if (group === null) throw new Error(`${parsed.command} is not a motion`);
  const step = { command: parsed.command, count0: parsed.count0, keys, group };
  return parsed.char === undefined ? step : { ...step, char: parsed.char };
}

/** What `stepCost` gives for the step of `parsed`, without building it. */
function parsedCost(parsed: ParsedCommand): number {
  const keys =
    (parsed.count0 > 0 ? String(parsed.count0).length : 0) +
    (parsed.command.length === 2 ? 2 : 1) +
    (parsed.char === undefined ? 0 : 1);
  return keys * KEY_WEIGHT + COMMAND_WEIGHT + COMMANDS[parsed.command].rank;
}

function stepCost(step: MoveStep): number {
  return (
    step.keys.length * KEY_WEIGHT + COMMAND_WEIGHT + COMMANDS[step.command].rank
  );
}

/** An edge between base states (cursor and desired column). */
interface Edge {
  readonly to: number;
  /** The search the command sets, or -1 when it keeps the current one. */
  readonly find: number;
  readonly step: MoveStep;
  readonly cost: number;
  /** The step's keystrokes. */
  readonly keys: number;
}

class MinHeap {
  private readonly costs: number[] = [];
  private readonly ids: number[] = [];

  get size(): number {
    return this.costs.length;
  }

  push(cost: number, id: number): void {
    const { costs, ids } = this;
    let i = costs.length;
    costs.push(cost);
    ids.push(id);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if ((costs[parent] ?? 0) <= cost) break;
      costs[i] = costs[parent] ?? 0;
      ids[i] = ids[parent] ?? 0;
      i = parent;
    }
    costs[i] = cost;
    ids[i] = id;
  }

  /** Removes the cheapest entry and returns its id. */
  pop(): number {
    const { costs, ids } = this;
    const top = ids[0] ?? -1;
    const lastCost = costs.pop() ?? 0;
    const lastId = ids.pop() ?? 0;
    const n = costs.length;
    if (n === 0) return top;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= n) break;
      const r = l + 1;
      const child = r < n && (costs[r] ?? 0) < (costs[l] ?? 0) ? r : l;
      if ((costs[child] ?? 0) >= lastCost) break;
      costs[i] = costs[child] ?? 0;
      ids[i] = ids[child] ?? 0;
      i = child;
    }
    costs[i] = lastCost;
    ids[i] = lastId;
    return top;
  }
}

/** The best way found to reach one cursor state. */
export interface Reached {
  readonly state: CursorState;
  readonly cost: number;
  readonly keystrokes: number;
  readonly parent: number | null;
  readonly step: MoveStep | null;
}

/**
 * Solves movement on one text with one set of allowed commands. Edges are
 * cached, so many searches on the same text share the work.
 *
 * With `visual` set the motions run in Visual mode, where the cursor can also
 * go onto the end of a line. Where the selection started makes no difference
 * to them, as hints never count `%`.
 */
export class MovementSolver {
  private readonly editor: Editor;
  private readonly plain: readonly NormalCommand[];
  private readonly findCommands: readonly NormalCommand[];
  private readonly repeats: readonly NormalCommand[];
  private readonly keepWant: boolean;
  private readonly keepFind: boolean;
  /** Base states: cursor and desired column, no remembered search. */
  private readonly bases: CursorState[] = [];
  private readonly baseIds = new Map<number, number>();
  /** Each line's characters, with how often each occurs. */
  private readonly lineChars = new Map<number, Map<string, number>>();
  private readonly states = new Map<number, CursorState>();
  /** Remembered searches; slot 0 is none. */
  private readonly finds: (LastFind | null)[] = [null];
  private readonly findIds = new Map<string, number>();
  /** Edges of each base, known for steps up to `most` keys. */
  private readonly edgeCache = new Map<
    number,
    { edges: readonly Edge[]; most: number }
  >();
  /** Single steps of the iterated commands, keyed by base and command. */
  private readonly stepCache = new Map<number, number>();

  constructor(
    readonly lines: readonly string[],
    allowed: ReadonlySet<NormalCommand>,
    options?: EditorOptions,
    private readonly visual = false,
  ) {
    this.editor = new Editor(createState(lines, { line: 0, col: 0 }, options));
    const movement = [...allowed].filter(
      (command) =>
        MOTION_SET.has(command) &&
        COMMANDS[command].group !== null &&
        COMMANDS[command].alias !== true,
    );
    this.findCommands = movement.filter((c) => FIND_COMMANDS.has(c));
    this.repeats = movement.filter((c) => REPEAT_FIND.has(c));
    this.plain = movement.filter(
      (c) => !FIND_COMMANDS.has(c) && !REPEAT_FIND.has(c),
    );
    // In a block, wanting the line end (after `$`) changes the selection.
    this.keepWant = visual || movement.some((c) => WANT_READERS.has(c));
    this.keepFind = this.repeats.length > 0;
  }

  private baseId(state: CursorState): number {
    const setCurswant = state.setCurswant || !this.keepWant;
    // Columns stay far below WANT_SLOTS in snippets; a larger desired
    // column (as `$` sets) means "the end of the line".
    const want = setCurswant ? 0 : Math.min(state.curswant, WANT_SLOTS - 2) + 1;
    const key = (state.line * WANT_SLOTS + state.col) * WANT_SLOTS + want;
    let id = this.baseIds.get(key);
    if (id === undefined) {
      id = this.bases.length;
      this.bases.push({
        line: state.line,
        col: state.col,
        curswant: setCurswant ? 0 : state.curswant,
        setCurswant,
        lastFind: null,
      });
      this.baseIds.set(key, id);
    }
    return id;
  }

  private findId(find: LastFind | null): number {
    if (!find || !this.keepFind) return 0;
    const key = `${find.forward ? "f" : "b"}${find.till ? "t" : "f"}${find.char}`;
    let id = this.findIds.get(key);
    if (id === undefined) {
      id = this.finds.length;
      if (id >= FIND_SLOTS) throw new Error("Too many distinct searches");
      this.finds.push(find);
      this.findIds.set(key, id);
    }
    return id;
  }

  /** The state for an id, made once and shared by every search. */
  private stateOf(id: number): CursorState {
    let state = this.states.get(id);
    if (state) return state;
    const base = this.bases[Math.floor(id / FIND_SLOTS)];
    if (!base) throw new Error(`Unknown state ${id}`);
    const slot = id % FIND_SLOTS;
    state = slot === 0 ? base : { ...base, lastFind: this.finds[slot] ?? null };
    this.states.set(id, state);
    return state;
  }

  /** Runs one command in the engine. */
  private run(state: CursorState, parsed: ParsedCommand): CursorState {
    const editor = this.editor;
    editor.cursor = { line: state.line, col: state.col };
    editor.curswant = state.curswant;
    editor.setCurswant = state.setCurswant;
    editor.lastFind = state.lastFind;
    if (this.visual) {
      editor.mode = "visual";
      editor.visual.anchor = { ...editor.cursor };
      const { count0, command, char } = parsed;
      runVisual(editor, {
        count0,
        command: command as MotionCommand,
        ...(char !== undefined && { char }),
      });
    } else {
      runNormal(editor, parsed);
    }
    return {
      line: editor.cursor.line,
      col: editor.cursor.col,
      curswant: editor.curswant,
      setCurswant: editor.setCurswant,
      lastFind: editor.lastFind,
    };
  }

  /** One plain step of an iterated command from a base state, cached. */
  private single(base: number, command: NormalCommand): number {
    const key = base * 64 + ITERATED_INDEX.indexOf(command);
    let to = this.stepCache.get(key);
    if (to === undefined) {
      const state = this.bases[base];
      if (!state) throw new Error(`Unknown base ${base}`);
      to = this.baseId(this.run(state, { count0: 0, command }));
      this.stepCache.set(key, to);
    }
    return to;
  }

  /**
   * Edges out of a base state for everything but `;` and `,`, cached: at
   * least those of up to `most` keys. Searches with little budget left
   * never pay for the long counts.
   */
  private baseEdges(base: number, most: number): readonly Edge[] {
    const cached = this.edgeCache.get(base);
    if (cached && cached.most >= most) return cached.edges;
    const state = this.bases[base];
    if (!state) throw new Error(`Unknown base ${base}`);
    // The cheapest edge to each resulting state. Steps are built only for
    // the winners, since most candidates lose.
    const best = new Map<
      number,
      { to: number; find: number; parsed: ParsedCommand; cost: number }
    >();
    const addBase = (toBase: number, find: number, parsed: ParsedCommand) => {
      if (toBase === base && find <= 0) return;
      const cost = parsedCost(parsed);
      const key = toBase * FIND_SLOTS + Math.max(find, 0);
      const known = best.get(key);
      if (!known || cost < known.cost) {
        best.set(key, { to: toBase, find, parsed, cost });
      }
    };
    const add = (to: CursorState, parsed: ParsedCommand, sets: boolean) => {
      addBase(this.baseId(to), sets ? this.findId(to.lastFind) : -1, parsed);
    };

    for (const command of this.plain) {
      const kind = COMMANDS[command].count;
      const length = command.length === 2 ? 2 : 1;
      if (length > most) continue;
      const limit = Math.min(hintCountLimit(command), countFits(most - length));
      if (ITERATED.has(command)) {
        // `{count}cmd` is `cmd` from where `{count-1}cmd` ended.
        const seen = new Set<number>([base]);
        let at = base;
        for (let count = 1; count <= limit; count++) {
          const next = this.single(at, command);
          if (seen.has(next)) break;
          seen.add(next);
          addBase(next, -1, { count0: count === 1 ? 0 : count, command });
          at = next;
        }
        continue;
      }
      add(
        this.run(state, { count0: 0, command }),
        { count0: 0, command },
        false,
      );
      if (kind === "none" || limit === 0) continue;
      if (kind === "line") {
        // A count past the last line lands on it too, so stop there.
        const lines = Math.min(this.lines.length, 10 ** (most - length) - 1);
        for (let count = 1; count <= lines; count++) {
          add(
            this.run(state, { count0: count, command }),
            { count0: count, command },
            false,
          );
        }
        continue;
      }
      // `$` and `g_` with a count go down count - 1 lines; sentence and
      // paragraph motions stop working once the count overshoots.
      let previous = base;
      for (let count = 2; count <= Math.min(MAX_COUNT, limit); count++) {
        const parsed = { count0: count, command };
        const to = this.run(state, parsed);
        const toBase = this.baseId(to);
        if (toBase === previous || toBase === base) break;
        add(to, parsed, false);
        previous = toBase;
      }
    }

    if (this.findCommands.length > 0) {
      const text = this.lines[state.line] ?? "";
      let chars = this.lineChars.get(state.line);
      if (!chars) {
        chars = new Map<string, number>();
        for (let col = 0; col < text.length; col = nextCol(text, col)) {
          const ch = charAt(text, col);
          chars.set(ch, (chars.get(ch) ?? 0) + 1);
        }
        this.lineChars.set(state.line, chars);
      }
      for (const command of this.findCommands) {
        if (most < 2) break;
        const limit = Math.min(hintCountLimit(command), countFits(most - 2));
        const forward = command === "f" || command === "t";
        const till = command === "t" || command === "T";
        for (const [char, occurrences] of chars) {
          const find: LastFind = { char, forward, till };
          for (let count = 1; count <= Math.min(occurrences, limit); count++) {
            // The engine's own search, without a whole command around it:
            // a find only moves the cursor and remembers the search.
            const col = searchChar(text, state.col, find, count, true);
            // A search that does not move only sets up `;`, which a larger
            // count always matches.
            if (col === null || col === state.col) continue;
            const parsed = { count0: count === 1 ? 0 : count, command, char };
            const to: CursorState = {
              line: state.line,
              col,
              curswant: 0,
              setCurswant: true,
              lastFind: find,
            };
            add(to, parsed, true);
          }
        }
      }
    }

    // Shortest first, so a search out of keys stops early.
    const edges = [...best.values()]
      .map(({ to, find, parsed, cost }) => {
        const step = stepFor(parsed);
        return { to, find, step, cost, keys: step.keys.length };
      })
      .sort((a, b) => a.keys - b.keys);
    this.edgeCache.set(base, { edges, most });
    return edges;
  }

  /** `;` and `,` edges, which depend on the remembered search. */
  private repeatEdges(base: number, findSlot: number): Edge[] {
    const find = this.finds[findSlot];
    const state = this.bases[base];
    if (!find || !state) return [];
    const text = this.lines[state.line] ?? "";
    const occurrences = text.split(find.char).length - 1;
    const out: Edge[] = [];
    const seen = new Set<number>();
    const from = { ...state, lastFind: find };
    for (const command of this.repeats) {
      const limit = Math.min(occurrences, hintCountLimit(command));
      for (let count = 1; count <= limit; count++) {
        const parsed = { count0: count === 1 ? 0 : count, command };
        const to = this.run(from, parsed);
        if (to.line === state.line && to.col === state.col) continue;
        const toBase = this.baseId(to);
        if (seen.has(toBase * 2 + (command === ";" ? 0 : 1))) continue;
        seen.add(toBase * 2 + (command === ";" ? 0 : 1));
        const step = stepFor(parsed);
        out.push({
          to: toBase,
          find: -1,
          step,
          cost: stepCost(step),
          keys: step.keys.length,
        });
      }
    }
    return out;
  }

  /**
   * Every state reachable from `start` in at most `maxKeys` keystrokes,
   * each with its best path. Keys are state ids.
   */
  explore(start: CursorState, maxKeys: number): Map<number, Reached> {
    const reached = new Map<number, Reached>();
    const done = new Set<number>();
    const heap = new MinHeap();
    const startId =
      this.baseId(start) * FIND_SLOTS + this.findId(start.lastFind);
    reached.set(startId, {
      state: this.stateOf(startId),
      cost: 0,
      keystrokes: 0,
      parent: null,
      step: null,
    });
    heap.push(0, startId);
    while (heap.size > 0) {
      const id = heap.pop();
      if (done.has(id)) continue;
      done.add(id);
      const node = reached.get(id);
      if (!node) continue;
      const base = Math.floor(id / FIND_SLOTS);
      const slot = id % FIND_SLOTS;
      const edges = this.baseEdges(base, maxKeys - node.keystrokes);
      const repeats = slot === 0 ? NO_EDGES : this.repeatEdges(base, slot);
      for (let e = 0; e < edges.length + repeats.length; e++) {
        const edge = e < edges.length ? edges[e] : repeats[e - edges.length];
        if (!edge) continue;
        const keystrokes = node.keystrokes + edge.keys;
        if (keystrokes > maxKeys) {
          // Base edges are shortest first: skip to the repeats.
          if (e < edges.length) e = edges.length - 1;
          continue;
        }
        const toSlot = edge.find >= 0 ? edge.find : slot;
        if (toSlot !== 0) {
          // Remembering a search is worth at most one key, two for till.
          const without = reached.get(edge.to * FIND_SLOTS);
          const slack = this.finds[toSlot]?.till ? 2 : 1;
          if (without && without.keystrokes + slack <= keystrokes) continue;
        }
        const toId = edge.to * FIND_SLOTS + toSlot;
        const cost = node.cost + edge.cost;
        const known = reached.get(toId);
        if (known && known.cost <= cost) continue;
        reached.set(toId, {
          state: this.stateOf(toId),
          cost,
          keystrokes,
          parent: id,
          step: edge.step,
        });
        heap.push(cost, toId);
      }
    }
    return reached;
  }
}

/** The path to a reached state, as steps from the start. */
export function planTo(
  reached: ReadonlyMap<number, Reached>,
  id: number,
): MovePlan {
  const end = reached.get(id);
  if (!end) throw new Error(`State ${id} was not reached`);
  const steps: MoveStep[] = [];
  for (let node: Reached | undefined = end; node?.step;) {
    steps.push(node.step);
    node = node.parent === null ? undefined : reached.get(node.parent);
  }
  steps.reverse();
  return { keystrokes: end.keystrokes, steps, end: end.state };
}

/** The best state reached at each cursor position, as `line:col` to id. */
export function bestByPosition(
  reached: ReadonlyMap<number, Reached>,
): Map<string, number> {
  const byPos = new Map<string, number>();
  for (const [id, node] of reached) {
    const pos = `${node.state.line}:${node.state.col}`;
    const current = byPos.get(pos);
    const currentCost =
      current === undefined
        ? Infinity
        : (reached.get(current)?.cost ?? Infinity);
    if (node.cost < currentCost) byPos.set(pos, id);
  }
  return byPos;
}

/** The fewest-keystroke plan from `start` to a position, or null. */
export function solveMove(
  solver: MovementSolver,
  start: CursorState,
  target: { line: number; col: number },
  maxKeys: number,
): MovePlan | null {
  const reached = solver.explore(start, maxKeys);
  const id = bestByPosition(reached).get(`${target.line}:${target.col}`);
  return id === undefined ? null : planTo(reached, id);
}
