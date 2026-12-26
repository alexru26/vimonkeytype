/**
 * The movement solver: the fewest keystrokes from one cursor position to
 * every other, using only the allowed commands.
 *
 * It is Dijkstra over cursor states. A state is the cursor plus what later
 * motions go by: the desired column for `j`, `k`, `G` and `gg`, the last
 * `f`/`t` search for `;` and `,`, and early in a path the window for the
 * screen commands. Every edge is one complete command with its count, worked
 * out by running the real engine, so the solver can never disagree with what
 * the keys do.
 *
 * Ties between solutions of the same length go to the one with fewer
 * commands, then to the lower total preference rank (see `COMMANDS`). Any
 * of those still equal may win, and which one can change with the most keys
 * a search may take.
 *
 * Searches (`/pat<CR>`, `?pat<CR>`) are a second layer. Once the motions
 * have found their best cost to every cursor, each target's cheapest search
 * comes from the cheapest cursor in the stretch of text from which the
 * pattern's next match is that target, and the motions go on from there.
 * Hints search for literal text without a count, never for text whose
 * matches overlap, and use no `n` or `N`: from a placed cursor a count
 * always types those as short.
 *
 * Working out edges is slow, so each command runs once for whatever decides
 * where it goes (`goesBy`): the cell, the line, the desired column or the
 * word. A count that repeats one step (`3w`, `5j`) is a walk along known
 * single steps.
 *
 * Most states differ only in the search they remember, so those are dropped
 * once they cannot lead to a better solution, only to one as good:
 *
 * - The first `;` or `,` after one can be retyped as the search itself for
 *   one key more (two for `t` and `T`, whose `;` skips an adjacent match like
 *   `2t` does). So when the same cursor without a search is reached with that
 *   many keys fewer, remembering never pays off.
 * - A repeated search has to match the best way without one. A quick pass
 *   that remembers none gives the most keys that leaves (`repeatBounds`).
 */
import {
  COMMANDS,
  hintCountLimit,
  type GroupId,
  hintable,
} from "@/skills/catalog";
import {
  MOTIONS,
  type EditorOptions,
  type Key,
  type NormalCommand,
  type Position,
} from "@/vim";
import { Editor, createState } from "@/vim/editor";
import { searchChar, type LastFind } from "@/vim/motions";
import { runNormal } from "@/vim/normal";
import { lineRows, updateTopline, validateCursor } from "@/vim/screen";
import { findIdent } from "@/vim/search";
import { runVisual } from "@/vim/visual";
import type { MotionCommand, ParsedCommand } from "@/vim/commands";
import { charAt, lastCol, nextCol, prevCol } from "@/vim/text";
import { MAX_COST, MinHeap, NONE, Pages, Paths, UNREACHED } from "./paths";

/** A cursor and the state movement commands carry between each other. */
export interface CursorState {
  readonly line: number;
  readonly col: number;
  readonly curswant: number;
  /** The desired column follows the cursor on the next command. */
  readonly setCurswant: boolean;
  readonly lastFind: LastFind | null;
  /**
   * The first line in the window, which the screen commands go by. A
   * search from a state without one leaves them out.
   */
  readonly topline?: number;
}

/** One complete command of a solution. */
export interface MoveStep {
  readonly command: NormalCommand;
  /** The typed count, 0 for none. */
  readonly count0: number;
  /** The character argument of `f`, `F`, `t` and `T`. */
  readonly char?: string;
  /** The text a search looks for. */
  readonly text?: string;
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

/**
 * A cursor state as a task starts it: placed, with nothing remembered, in a
 * window that starts at `topline` when the window matters.
 */
export function placedCursor(
  line: number,
  col: number,
  topline?: number,
): CursorState {
  const placed = { line, col, curswant: 0, setCurswant: true, lastFind: null };
  return topline === undefined ? placed : { ...placed, topline };
}

/**
 * Commands whose count repeats one step, so `3w` is `w` from where `2w`
 * ends. `*` and `#` do when they search for a keyword: they land on it, so
 * the next one searches for it again (not for other text, which a match
 * can be part of a longer run of). Not `(`, `)`, `{` and `}`: a count past
 * the last sentence or paragraph fails without moving, while repeating the
 * key does move.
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
  "*",
  "#",
]);
/** The searches for the word under the cursor. */
const STARS = new Set<NormalCommand>(["*", "#"]);
/**
 * Commands that go to the desired column, so states keep it apart. The
 * screen commands do in Neovim, which has 'nostartofline'.
 */
const WANT_READERS = new Set<NormalCommand>([
  "j",
  "k",
  "G",
  "gg",
  "H",
  "M",
  "L",
  "<C-d>",
  "<C-u>",
  "<C-f>",
  "<C-b>",
]);
const FIND_COMMANDS = new Set<NormalCommand>(["f", "F", "t", "T"]);
/**
 * Commands that go by the cursor line, whatever the column. Those that go
 * by the desired column alone are `G`, `gg`, `H`, `M` and `L`.
 */
const LINE_READERS = new Set<NormalCommand>([
  "0",
  "^",
  "$",
  "g_",
  "+",
  "-",
  "{",
  "}",
]);
const COLUMN_READERS = new Set<NormalCommand>(["G", "gg", "H", "M", "L"]);
/** Sentence motions, whose counts repeat one step inside the text. */
const SENTENCES = new Set<NormalCommand>(["(", ")"]);
const REPEAT_FIND = new Set<NormalCommand>([";", ","]);
const NO_EDGES: Edges = {
  size: 0,
  to: new Int32Array(0),
  step: new Int32Array(0),
  find: null,
  top: null,
};
/** A keyword character, which `*` and `#` look for first. */
const KEYWORD = /[\p{L}\p{N}_]/u;
/** The largest count on `*` and `#` searching for other text. */
const STAR_COUNT = 3;
/** Far beyond any useful count; a guard against endless loops. */
const MAX_COUNT = 9999;
const MOTION_SET = new Set<NormalCommand>(MOTIONS);
/**
 * Commands the motion edges leave out: searches are a layer of their own,
 * and `n` and `N` would need the last search in every state.
 */
const NOT_PLAIN = new Set<NormalCommand>(["/", "?", "n", "N"]);
/** The searches, which hints type out. */
const SEARCHES = new Set<NormalCommand>(["/", "?"]);

/**
 * The allowed commands a movement solver moves with: the searches, and the
 * motions with edges of their own. Solvers of the same ones move alike.
 */
export function movementCommands(
  allowed: ReadonlySet<NormalCommand>,
  visual = false,
): NormalCommand[] {
  return [...allowed].filter(
    (command) =>
      SEARCHES.has(command) ||
      (MOTION_SET.has(command) &&
        COMMANDS[command].group !== null &&
        hintable(command) &&
        !NOT_PLAIN.has(command) &&
        COMMANDS[command].group !== MARK_GROUP &&
        !(visual && NOT_VISUAL.has(command))),
  );
}
/** Marks and the jumplist, which round-trip tasks plan for themselves. */
const MARK_GROUP = "marks-jumplist";
/** Commands that go by the window, so states keep its topline. */
const SCREEN_COMMANDS = new Set<NormalCommand>([
  "H",
  "M",
  "L",
  "<C-d>",
  "<C-u>",
  "<C-f>",
  "<C-b>",
]);
/**
 * The largest count hints use with each screen command: a line of the
 * window for `H` and `L`, a few pages for `<C-f>` and `<C-b>`. `<C-d>` and
 * `<C-u>` take none, as theirs changes how far later ones scroll.
 */
const SCREEN_COUNTS: Partial<Record<NormalCommand, number>> = {
  H: 16,
  L: 16,
  "<C-f>": 3,
  "<C-b>": 3,
};
/**
 * How many keys into a path the window is kept. Screen commands come early
 * in a plan or not at all, and keeping the window through every path would
 * tell apart each of the many windows a line shows in.
 */
const TRACKED_KEYS = 5;
/** In Visual mode Neovim maps `*` and `#`, so hints leave them out there. */
const NOT_VISUAL = new Set<NormalCommand>(["*", "#"]);
/** The longest text a hint searches for. */
const MAX_PATTERN = 6;
/** Searches of this many keys or more bound where `;` and `,` can pay. */
const BOUNDED_KEYS = 5;
/** The fewest keys a search takes: `/`, a character and `<CR>`. */
const MIN_SEARCH = 3;

/** Keystrokes dominate, then command count, then rank (each below 1000). */
export const KEY_WEIGHT = 1_000_000;
export const COMMAND_WEIGHT = 1_000;
/** Room for the searches that states remember. */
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

function stepCost(step: MoveStep): number {
  return (
    step.keys.length * KEY_WEIGHT + COMMAND_WEIGHT + COMMANDS[step.command].rank
  );
}

/**
 * Edges from a state, shortest first. Long texts have about a million, so
 * they are packed: edge `e` goes to base `to[e]` by the step numbered
 * `step[e]`. It sets search slot `find[e]` and leaves the window at `top[e]`
 * where those are given; otherwise the state keeps the search it remembers,
 * and the window follows the cursor.
 */
interface Edges {
  readonly size: number;
  readonly to: Int32Array;
  readonly step: Int32Array;
  readonly find: Int32Array | null;
  readonly top: Int32Array | null;
}

/** The keys `;` and `,` have to match to be of use, by character. */
interface RepeatBounds {
  /** For landing on a line. */
  readonly byLine: ReadonlyMap<string, Uint8Array>;
  /** For landing anywhere. */
  readonly most: ReadonlyMap<string, number>;
}

/** Edges known for steps up to `most` keys. */
interface KnownEdges {
  readonly edges: Edges;
  readonly most: number;
}

/** The best way found to reach one cursor state. */
export interface Reached {
  readonly state: CursorState;
  readonly cost: number;
  readonly keystrokes: number;
  readonly parent: number | null;
  readonly step: MoveStep | null;
}

/** The cursor states of one text: what their numbers stand for. */
interface Atlas {
  /** Base states: cursor and desired column, no remembered search. */
  readonly bases: CursorState[];
  /** The cell of each base: its cursor, whatever the desired column. */
  readonly cellOf: number[];
  /** The line of each base. */
  readonly lineOf: number[];
  readonly cells: { readonly line: number; readonly col: number }[];
  /** Remembered searches; slot 0 is none. */
  readonly finds: (LastFind | null)[];
  /** Every step an edge takes, made once: edges hold their number. */
  readonly steps: MoveStep[];
  /** How many toplines states tell apart: 1 when the screen is not kept. */
  readonly tops: number;
  /** The topline slot of a state whose window is no longer kept. */
  readonly untracked: number;
}

/**
 * Every state a search reached with the best way to it, by numbers given in
 * the order they were reached. States are made into objects when asked for.
 */
export class ReachedStates {
  private readonly made = new Map<number, Reached>();

  constructor(
    private readonly paths: Paths,
    private readonly atlas: Atlas,
  ) {}

  get size(): number {
    return this.paths.size;
  }

  get(id: number): Reached | undefined {
    const known = this.made.get(id);
    if (known || id < 0 || id >= this.size) return known;
    const { paths, atlas } = this;
    const place = paths.place[id] ?? 0;
    const base = atlas.bases[Math.floor(place / atlas.tops)];
    if (!base) throw new Error(`Unknown state ${id}`);
    const top = place % atlas.tops;
    const parent = paths.parent[id] ?? NONE;
    const node: Reached = {
      state: {
        ...base,
        lastFind: atlas.finds[paths.slot[id] ?? 0] ?? null,
        ...(top !== atlas.untracked && { topline: top }),
      },
      cost: paths.cost[id] ?? 0,
      keystrokes: paths.keystrokes[id] ?? 0,
      parent: parent === NONE ? null : parent,
      step: atlas.steps[paths.step[id] ?? NONE] ?? null,
    };
    this.made.set(id, node);
    return node;
  }

  *[Symbol.iterator](): Generator<[number, Reached]> {
    for (let id = 0; id < this.size; id++) {
      const node = this.get(id);
      if (node) yield [id, node];
    }
  }

  /** The best state at each cell, in the order cells were reached. */
  bestAtCells(): { line: number; col: number; id: number }[] {
    const { paths, atlas } = this;
    const best = new Int32Array(atlas.cells.length).fill(NONE);
    const order: number[] = [];
    for (let id = 0; id < this.size; id++) {
      const base = Math.floor((paths.place[id] ?? 0) / atlas.tops);
      const cell = atlas.cellOf[base] ?? 0;
      const known = best[cell] ?? NONE;
      if (known === NONE) order.push(cell);
      else if ((paths.cost[id] ?? 0) >= (paths.cost[known] ?? 0)) continue;
      best[cell] = id;
    }
    return order.map((cell) => ({
      line: atlas.cells[cell]?.line ?? 0,
      col: atlas.cells[cell]?.col ?? 0,
      id: best[cell] ?? NONE,
    }));
  }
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
  private readonly atlas: Atlas;
  private readonly baseIds = new Map<number, number>();
  private readonly cellIds = new Map<number, number>();
  /** Each line's characters, with the columns of each. */
  private readonly lineChars = new Map<number, Map<string, number[]>>();
  private readonly findIds = new Map<string, number>();
  /** Edges by base, but for `f`, `F`, `t` and `T`. */
  private readonly plainEdges: (KnownEdges | undefined)[] = [];
  /** Edges of `f`, `F`, `t` and `T`, by cell. */
  private readonly findEdges: (KnownEdges | undefined)[] = [];
  /** Collects a base's edges: where each base is among them, or nothing. */
  private readonly draftAt: (number | undefined)[] = [];
  /** Edges of `;` and `,`, by cell and search slot. */
  private readonly repeatEdges = new Map<number, Edges>();
  private readonly stepCosts: number[] = [];
  private readonly stepKeys: number[] = [];
  /** Steps that go by the desired column alone. */
  private readonly stepByWant: boolean[] = [];
  private readonly stepIds = new Map<string, number>();
  /** The numbers of steps without a character, by command and count. */
  private readonly countSteps = new Map<NormalCommand, number[]>();
  /**
   * Where commands go, by command and what they go by (`goesBy`): for each
   * count as typed, 0 for none, as far as asked for.
   */
  private readonly runs = new Map<NormalCommand, Map<number, number[]>>();
  /** The same for commands that stay on their cell, by base and count. */
  private readonly stays = new Map<NormalCommand, Map<number, number>>();
  /** The searches hints may use. */
  private readonly searches: readonly ("/" | "?")[];
  private patterns: SearchPatterns | null = null;
  /** The screen commands hints may use. */
  private readonly screen: readonly NormalCommand[];
  private readonly tops: number;
  private readonly untracked: number;
  /** No line wraps, so each takes one row of the window. */
  private readonly oneRow: boolean;
  /**
   * Where the window starts after a move, by topline and base reached, or
   * line reached when no line wraps.
   */
  private readonly topCache: (number | undefined)[][] = [];
  /** Screen commands other than `H`, `M` and `L`, which go by the base. */
  private readonly paging: boolean;
  /** Screen command edges, by topline and what they go by. */
  private readonly screenCache = new Map<number, Edges>();

  constructor(
    readonly lines: readonly string[],
    allowed: ReadonlySet<NormalCommand>,
    options?: EditorOptions,
    private readonly visual = false,
  ) {
    this.editor = new Editor(createState(lines, { line: 0, col: 0 }, options));
    const used = movementCommands(allowed, visual);
    const movement = used.filter((c) => !SEARCHES.has(c));
    // Selections are planned without a window, so never by the screen.
    this.screen = visual ? [] : movement.filter((c) => SCREEN_COMMANDS.has(c));
    this.paging = this.screen.some((c) => !COLUMN_READERS.has(c));
    // One slot per topline, and one for a window no longer kept.
    this.untracked = this.screen.length > 0 ? Math.max(lines.length, 1) : 0;
    this.tops = this.untracked + 1;
    this.oneRow = lines.every(
      (line) => lineRows(line, this.editor.options) === 1,
    );
    this.searches = (["/", "?"] as const).filter((c) => used.includes(c));
    this.findCommands = movement.filter((c) => FIND_COMMANDS.has(c));
    this.repeats = movement.filter((c) => REPEAT_FIND.has(c));
    this.plain = movement.filter(
      (c) =>
        !FIND_COMMANDS.has(c) && !REPEAT_FIND.has(c) && !SCREEN_COMMANDS.has(c),
    );
    // In a block, wanting the line end (after `$`) changes the selection.
    this.keepWant = visual || movement.some((c) => WANT_READERS.has(c));
    this.keepFind = this.repeats.length > 0;
    this.atlas = {
      bases: [],
      cellOf: [],
      lineOf: [],
      cells: [],
      finds: [null],
      steps: [],
      tops: this.tops,
      untracked: this.untracked,
    };
  }

  /** The number of the step that types `command`, `count` times. */
  private countStep(command: NormalCommand, count0: number): number {
    let counts = this.countSteps.get(command);
    if (!counts) this.countSteps.set(command, (counts = []));
    return (counts[count0] ??= this.stepId({ command, count0 }));
  }

  /** The number of the step that types `parsed`. */
  private stepId(parsed: ParsedCommand): number {
    const key = `${parsed.command} ${parsed.count0} ${parsed.char ?? ""}`;
    let id = this.stepIds.get(key);
    if (id === undefined) {
      id = this.addStep(stepFor(parsed));
      this.stepIds.set(key, id);
    }
    return id;
  }

  private addStep(step: MoveStep): number {
    this.atlas.steps.push(step);
    this.stepCosts.push(stepCost(step));
    this.stepByWant.push(COLUMN_READERS.has(step.command));
    return this.stepKeys.push(step.keys.length) - 1;
  }

  /**
   * Packs edges to `to` by `step`, shortest first, so a search out of keys
   * stops early. `find` and `top` go along where given.
   */
  private pack(
    to: readonly number[],
    step: readonly number[],
    find?: readonly number[],
    top?: readonly number[],
  ): Edges {
    const size = to.length;
    if (size === 0) return NO_EDGES;
    const order = new Int32Array(size);
    for (let length = 1, n = 0; n < size; length++)
      for (let e = 0; e < size; e++)
        if (this.stepKeys[step[e] ?? NONE] === length) order[n++] = e;
    const packed = (values: readonly number[]) =>
      order.map((e) => values[e] ?? 0);
    return {
      size,
      to: packed(to),
      step: packed(step),
      find: find ? packed(find) : null,
      top: top ? packed(top) : null,
    };
  }

  private baseId(state: CursorState): number {
    const setCurswant = state.setCurswant || !this.keepWant;
    // Columns stay far below WANT_SLOTS in snippets; a larger desired
    // column (as `$` sets) means "the end of the line".
    const want = setCurswant ? 0 : Math.min(state.curswant, WANT_SLOTS - 2) + 1;
    const key = (state.line * WANT_SLOTS + state.col) * WANT_SLOTS + want;
    let id = this.baseIds.get(key);
    if (id === undefined) {
      const { bases, cellOf, lineOf, cells } = this.atlas;
      id = bases.length;
      const at = state.line * WANT_SLOTS + state.col;
      let cell = this.cellIds.get(at);
      if (cell === undefined) {
        cell = cells.length;
        cells.push({ line: state.line, col: state.col });
        this.cellIds.set(at, cell);
      }
      cellOf.push(cell);
      lineOf.push(state.line);
      bases.push({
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

  private base(id: number): CursorState {
    const base = this.atlas.bases[id];
    if (!base) throw new Error(`Unknown base ${id}`);
    return base;
  }

  private findId(find: LastFind | null): number {
    if (!find || !this.keepFind) return 0;
    const key = `${find.forward ? "f" : "b"}${find.till ? "t" : "f"}${find.char}`;
    let id = this.findIds.get(key);
    if (id === undefined) {
      id = this.atlas.finds.length;
      if (id >= FIND_SLOTS) throw new Error("Too many distinct searches");
      this.atlas.finds.push(find);
      this.findIds.set(key, id);
    }
    return id;
  }

  /**
   * Where the window starts once the cursor reaches `base` from a window
   * that started at `top`: Neovim's `update_topline` after the command.
   */
  private topAfter(top: number, base: number): number {
    if (top === this.untracked) return top;
    const { line, col } = this.base(base);
    const tops = this.topsFrom(top);
    // When every line takes one row, only the line of the cursor matters.
    const at = this.oneRow ? line : base;
    const known = tops[at];
    if (known !== undefined) return known;
    const editor = this.editor;
    editor.cursor = { line, col };
    editor.view = { ...editor.view, topline: top, valid: false };
    updateTopline(editor);
    validateCursor(editor);
    return (tops[at] = editor.view.topline);
  }

  /** What `topAfter` found for a window that started at `top`. */
  private topsFrom(top: number): (number | undefined)[] {
    return (this.topCache[top] ??= []);
  }

  /**
   * Edges of the screen commands from a base in a window from `top`, for
   * every count hints use, whatever keys are left: the cache is shared by
   * searches with different budgets. `H`, `M` and `L` go by the window and
   * the desired column alone, so when hints use no others (`paging`), all
   * the bases that share those share the edges.
   */
  private screenEdges(base: number, top: number): Edges {
    const by = this.paging ? base : this.wantOf(base);
    const key = by * this.tops + top;
    const cached = this.screenCache.get(key);
    if (cached) return cached;
    const tos: number[] = [];
    const steps: number[] = [];
    const toTops: number[] = [];
    const seen = new Set<number>();
    for (const command of this.screen) {
      const limit = Math.min(
        hintCountLimit(command),
        SCREEN_COUNTS[command] ?? 1,
      );
      for (let count = 1; count <= Math.max(limit, 1); count++) {
        const count0 = count === 1 ? 0 : count;
        const run = this.screenRun(this.base(base), top, { count0, command });
        const place = run.to * this.tops + run.top;
        if (seen.has(place)) continue;
        seen.add(place);
        tos.push(run.to);
        toTops.push(run.top);
        steps.push(this.countStep(command, count0));
      }
    }
    const edges = this.pack(tos, steps, undefined, toTops);
    this.screenCache.set(key, edges);
    return edges;
  }

  /** Where a screen command leaves the cursor and the window. */
  private screenRun(
    state: CursorState,
    top: number,
    parsed: ParsedCommand,
  ): { to: number; top: number } {
    const editor = this.editor;
    editor.cursor = { line: state.line, col: state.col };
    editor.curswant = state.curswant;
    editor.setCurswant = state.setCurswant;
    editor.view = {
      ...editor.view,
      topline: top,
      valid: true,
      validLine: state.line,
    };
    runNormal(editor, parsed);
    updateTopline(editor);
    validateCursor(editor);
    return {
      to: this.baseId({
        line: editor.cursor.line,
        col: editor.cursor.col,
        curswant: editor.curswant,
        setCurswant: editor.setCurswant,
        lastFind: null,
      }),
      top: editor.view.topline,
    };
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
      // Neovim's `%` goes by the previous context mark, which an earlier run
      // must not leave behind.
      editor.jumps = { ...editor.jumps, pcmark: null };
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

  /**
   * What decides where a command goes from a base, as a number: the word
   * for `*` and `#`, the desired column or line for those in
   * `COLUMN_READERS` and `LINE_READERS`, the whole base for other commands
   * that go to the desired column, and otherwise the cell.
   * Null when the command must run from the base itself.
   */
  private goesBy(base: number, command: NormalCommand): number | null {
    if (STARS.has(command)) {
      const { line, col } = this.base(base);
      const word = findIdent(this.lines[line] ?? "", col);
      return word && line * WANT_SLOTS + word.start;
    }
    if (COLUMN_READERS.has(command)) return this.wantOf(base);
    if (LINE_READERS.has(command)) return this.base(base).line;
    if (WANT_READERS.has(command)) return base;
    return this.atlas.cellOf[base] ?? 0;
  }

  /** The desired column of a base; 0 when 'startofline' ignores it. */
  private wantOf(base: number): number {
    if (this.editor.options.startofline) return 0;
    const { col, curswant, setCurswant } = this.base(base);
    return Math.min(setCurswant ? col : curswant, WANT_SLOTS - 1);
  }

  /** The bases a command goes to from `base`, by typed count, 0 for none. */
  private runsFrom(base: number, command: NormalCommand): number[] {
    const by = this.goesBy(base, command);
    if (by === null) return [];
    let known = this.runs.get(command);
    if (!known) this.runs.set(command, (known = new Map()));
    let counts = known.get(by);
    if (!counts) known.set(by, (counts = []));
    return counts;
  }

  /**
   * The base a command typed with `count0` goes to from `base`, whose runs
   * so far are `known`.
   */
  private runFrom(
    base: number,
    command: NormalCommand,
    count0: number,
    known: number[],
  ): number {
    const before = known[count0];
    if (before !== undefined) return before;
    // A command that fails leaves the desired column of its own base, so
    // only that base can go by it.
    const key = base * (MAX_COUNT + 1) + count0;
    let stayed = this.stays.get(command);
    const stay = stayed?.get(key);
    if (stay !== undefined) return stay;
    const to = this.baseId(this.run(this.base(base), { count0, command }));
    const { cellOf } = this.atlas;
    if (cellOf[to] !== cellOf[base] || WANT_READERS.has(command)) {
      known[count0] = to;
      return to;
    }
    if (!stayed) this.stays.set(command, (stayed = new Map()));
    stayed.set(key, to);
    return to;
  }

  /**
   * Where `command` with a count of `count` leaves the cursor `from`, as
   * the engine runs it. `char` is the argument of `f`, `F`, `t` and `T`.
   */
  goesTo(
    from: CursorState,
    command: NormalCommand,
    count: number,
    char?: string,
  ): Position {
    if (char !== undefined) {
      const forward = command === "f" || command === "t";
      const till = command === "t" || command === "T";
      const text = this.lines[from.line] ?? "";
      const find = { char, forward, till };
      const col = searchChar(text, from.col, find, count, true);
      return { line: from.line, col: col ?? from.col };
    }
    return this.base(this.countFrom(this.baseId(from), command, count));
  }

  /**
   * The base a command goes to from `base` with a count of `count`, 1 for
   * none. Counts that repeat one step follow the steps already known.
   */
  private countFrom(
    base: number,
    command: NormalCommand,
    count: number,
  ): number {
    const run = (count0: number) =>
      this.runFrom(base, command, count0, this.runsFrom(base, command));
    if (count === 1) return run(0);
    const sentences = SENTENCES.has(command);
    if (!sentences && (!ITERATED.has(command) || STARS.has(command)))
      return run(count);
    let at = base;
    for (let n = 1; n <= count; n++) {
      const next = this.runFrom(at, command, 0, this.runsFrom(at, command));
      // Where a step fails or comes to an edge, a count can do otherwise.
      if (next === at) return run(count);
      if (sentences && n < count && !this.isInside(next)) return run(count);
      at = next;
    }
    return at;
  }

  /**
   * Edges out of a base state for the commands but `f`, `F`, `t`, `T`, `;`
   * and `,`, cached: at least those of up to `most` keys. Searches with
   * little budget left never pay for the long counts.
   */
  private plainFrom(base: number, most: number): Edges {
    const cached = this.plainEdges[base];
    if (cached && cached.most >= most) return cached.edges;
    const state = this.base(base);
    const { draftAt, stepCosts } = this;
    const tos: number[] = [];
    const steps: number[] = [];
    // Only the cheapest edge to each resulting state is kept.
    const add = (to: number, step: number) => {
      if (to === base) return;
      const known = draftAt[to];
      if (known === undefined) {
        draftAt[to] = tos.push(to) - 1;
        steps.push(step);
      } else if (
        (stepCosts[step] ?? 0) < (stepCosts[steps[known] ?? NONE] ?? 0)
      ) {
        steps[known] = step;
      }
    };

    for (const command of this.plain) {
      const kind = COMMANDS[command].count;
      const length = command.length === 2 ? 2 : 1;
      if (length > most) continue;
      const star = STARS.has(command);
      const keyword =
        star && KEYWORD.test(this.lines[state.line]?.slice(state.col) ?? "");
      const limit = Math.min(
        hintCountLimit(command),
        countFits(most - length),
        star && !keyword ? STAR_COUNT : Infinity,
      );
      const runs = this.runsFrom(base, command);
      const once = this.runFrom(base, command, 0, runs);
      add(once, this.countStep(command, 0));
      if (ITERATED.has(command) && (!star || keyword)) {
        // `{count}cmd` is `cmd` from where `{count-1}cmd` ended.
        const seen = new Set<number>([base]);
        let at = once;
        for (let count = 2; count <= limit && !seen.has(at); count++) {
          seen.add(at);
          at = this.runFrom(at, command, 0, this.runsFrom(at, command));
          if (!seen.has(at)) add(at, this.countStep(command, count));
        }
        continue;
      }
      if (kind === "none" || limit === 0) continue;
      if (kind === "line") {
        // A count past the last line lands on it too, so stop there.
        const lines = Math.min(this.lines.length, 10 ** (most - length) - 1);
        for (let count = 1; count <= lines; count++) {
          const to = this.runFrom(base, command, count, runs);
          add(to, this.countStep(command, count));
        }
        continue;
      }
      // `$` and `g_` with a count go down count - 1 lines; sentence and
      // paragraph motions stop working once the count overshoots.
      let previous = once;
      for (let count = 2; count <= Math.min(MAX_COUNT, limit); count++) {
        const to = SENTENCES.has(command)
          ? this.countFrom(base, command, count)
          : this.runFrom(base, command, count, runs);
        if (to === previous || to === base) break;
        add(to, this.countStep(command, count));
        previous = to;
      }
    }
    // Without `;` and `,` nothing remembers a search, so these go with the
    // others.
    if (!this.keepFind) {
      const finds = this.findsFrom(base, most);
      finds.to.forEach((to, e) => add(to, finds.step[e] ?? 0));
    }
    for (const to of tos) draftAt[to] = undefined;
    const edges = this.pack(tos, steps);
    this.plainEdges[base] = { edges, most };
    return edges;
  }

  /** Whether a base is off the edges of the text and of its line's end. */
  private isInside(base: number): boolean {
    const { line, col } = this.base(base);
    if (line === 0 || line === this.lines.length - 1) return false;
    return col === 0 || col < lastCol(this.lines[line] ?? "");
  }

  /** Every `f`, `F`, `t` and `T` of up to `most` keys that moves. */
  private findsFrom(
    base: number,
    most: number,
  ): { to: number[]; step: number[]; find: number[] } {
    const out = {
      to: new Array<number>(),
      step: new Array<number>(),
      find: new Array<number>(),
    };
    if (this.findCommands.length === 0 || most < 2) return out;
    const { line, col: from } = this.base(base);
    const text = this.lines[line] ?? "";
    for (const command of this.findCommands) {
      const limit = Math.min(hintCountLimit(command), countFits(most - 2));
      const forward = command === "f" || command === "t";
      const till = command === "t" || command === "T";
      for (const [char, cols] of this.charsOn(line)) {
        const find: LastFind = { char, forward, till };
        const slot = this.findId(find);
        // The matches after the cursor, or before it from the last on.
        const after = cols.findIndex((col) =>
          forward ? col > from : col >= from,
        );
        const split = after === NONE ? cols.length : after;
        const matches = forward ? cols.length - split : split;
        for (let count = 1; count <= Math.min(matches, limit); count++) {
          const match = cols[forward ? split + count - 1 : split - count] ?? 0;
          const col = !till
            ? match
            : forward
              ? prevCol(text, match)
              : match + char.length;
          // A search that does not move only sets up `;`, which a larger
          // count always matches.
          if (col === from) continue;
          out.to.push(this.placedBase(line, col));
          out.step.push(
            this.stepId({ count0: count === 1 ? 0 : count, command, char }),
          );
          out.find.push(slot);
        }
      }
    }
    return out;
  }

  /** The columns of each character on a line, in order. */
  private charsOn(line: number): ReadonlyMap<string, readonly number[]> {
    let chars = this.lineChars.get(line);
    if (chars) return chars;
    chars = new Map<string, number[]>();
    const text = this.lines[line] ?? "";
    for (let col = 0; col < text.length; col = nextCol(text, col)) {
      const char = charAt(text, col);
      const cols = chars.get(char);
      if (cols) cols.push(col);
      else chars.set(char, [col]);
    }
    this.lineChars.set(line, chars);
    return chars;
  }

  /** The base of a cursor whose desired column follows it. */
  private placedBase(line: number, col: number): number {
    return this.baseId({
      line,
      col,
      curswant: 0,
      setCurswant: true,
      lastFind: null,
    });
  }

  /** `f`, `F`, `t` and `T` edges, which any base of a cell shares. */
  private findFrom(base: number, most: number): Edges {
    if (!this.keepFind || this.findCommands.length === 0) return NO_EDGES;
    const cell = this.atlas.cellOf[base] ?? 0;
    const cached = this.findEdges[cell];
    if (cached && cached.most >= most) return cached.edges;
    const { to, step, find } = this.findsFrom(base, most);
    const edges = this.pack(to, step, find);
    this.findEdges[cell] = { edges, most };
    return edges;
  }

  /** `;` and `,` edges, which depend on the remembered search. */
  private repeatFrom(base: number, slot: number): Edges {
    const find = this.atlas.finds[slot];
    if (!find) return NO_EDGES;
    const key = (this.atlas.cellOf[base] ?? 0) * FIND_SLOTS + slot;
    const cached = this.repeatEdges.get(key);
    if (cached) return cached;
    const { line, col: from } = this.base(base);
    const text = this.lines[line] ?? "";
    const occurrences = this.charsOn(line).get(find.char)?.length ?? 0;
    const tos: number[] = [];
    const steps: number[] = [];
    for (const command of this.repeats) {
      const forward = command === ";" ? find.forward : !find.forward;
      const limit = Math.min(occurrences, hintCountLimit(command));
      let last = from;
      for (let count = 1; count <= limit; count++) {
        // The engine's own search, without a whole command around it. A
        // single `;` after `t` skips a match right after the cursor.
        const stop = !(count === 1 && find.till);
        const col = searchChar(text, from, { ...find, forward }, count, stop);
        if (col === null) break;
        // `2;` after `t` can go where `;` does.
        if (col === from || col === last) continue;
        last = col;
        tos.push(this.placedBase(line, col));
        steps.push(this.countStep(command, count === 1 ? 0 : count));
      }
    }
    const edges = this.pack(tos, steps);
    this.repeatEdges.set(key, edges);
    return edges;
  }

  /**
   * Every state reachable from `start` in at most `maxKeys` keystrokes,
   * each with its best path.
   */
  explore(start: CursorState, maxKeys: number): ReachedStates {
    const paths = new Paths();
    const windowed = this.screen.length > 0 && start.topline !== undefined;
    const top = windowed
      ? Math.min(start.topline ?? 0, this.untracked - 1)
      : this.untracked;
    const base = this.baseId(start);
    const place = base * this.tops + top;
    paths.offer(place, this.findId(start.lastFind), 0, 0, NONE, NONE);
    // The bounds take a pass of their own, which short searches never earn.
    const bounds =
      this.keepFind && maxKeys >= BOUNDED_KEYS
        ? this.repeatBounds(base, maxKeys)
        : null;
    this.walk(paths, [0], maxKeys, bounds);
    if (this.searches.length > 0) {
      const landed = this.searchLayer(paths, maxKeys);
      if (landed.length > 0) this.walk(paths, landed, maxKeys, bounds);
    }
    paths.finish();
    return new ReachedStates(paths, this.atlas);
  }

  /**
   * The most keys any path from `base` can take and still gain from a `;`
   * or `,`: those of the best paths that remember no search nor go by the
   * window, which it has to match.
   */
  private repeatBounds(base: number, maxKeys: number): RepeatBounds {
    const paths = new Paths();
    const place = base * this.tops + this.untracked;
    paths.offer(place, 0, 0, 0, NONE, NONE);
    this.walk(paths, [0], maxKeys, null, false);
    const fewest = new Map<number, number>();
    const { bases } = this.atlas;
    for (let id = 0; id < paths.size; id++) {
      const base = bases[Math.floor((paths.place[id] ?? 0) / this.tops)];
      // A repeated search leaves the desired column to follow the cursor.
      if (!base?.setCurswant) continue;
      const cell = base.line * WANT_SLOTS + base.col;
      const keys = paths.keystrokes[id] ?? 0;
      if (keys < (fewest.get(cell) ?? Infinity)) fewest.set(cell, keys);
    }
    const byLine = new Map<string, Uint8Array>();
    const most = new Map<string, number>();
    this.lines.forEach((text, line) => {
      const keysTo = (col: number) =>
        fewest.get(line * WANT_SLOTS + col) ?? maxKeys;
      for (let col = 0; col < text.length; col = nextCol(text, col)) {
        const char = charAt(text, col);
        // `t` and `T` stop on either side of the character.
        const keys = Math.max(
          keysTo(col),
          col > 0 ? keysTo(prevCol(text, col)) : 0,
          keysTo(nextCol(text, col)),
        );
        let lines = byLine.get(char);
        if (!lines)
          byLine.set(char, (lines = new Uint8Array(this.lines.length)));
        lines[line] = Math.max(lines[line] ?? 0, keys);
        most.set(char, Math.max(most.get(char) ?? 0, keys));
      }
    });
    return { byLine, most };
  }

  /**
   * Dijkstra from the `from` states, the ones of the current layer of
   * `paths`, along motion edges. With `bounds`, states only a repeated
   * search could make better than others are dropped once none can, which
   * can change which of several equally good paths is found. Without
   * `remember`, no state remembers a search.
   */
  private walk(
    paths: Paths,
    from: readonly number[],
    maxKeys: number,
    bounds: RepeatBounds | null,
    remember = true,
  ): void {
    const { tops, untracked, stepKeys, stepCosts, stepByWant } = this;
    const { bases, finds, lineOf } = this.atlas;
    const heap = new MinHeap();
    const done: boolean[] = [];
    // By base in each window: the fewest keys to a state that remembers no
    // search, and the least cost of any state.
    const without = new Pages(UNREACHED);
    const cheapest = new Pages(MAX_COST);
    // Keys to the first state whose shared edges were taken: `f`-style ones
    // by base, those that go by the desired column by that.
    const found = new Pages(UNREACHED);
    const wanted = new Pages(UNREACHED);

    // The bounds of each search slot's character, looked up once.
    const mosts: number[] = [];
    const heres: (Uint8Array | undefined)[] = [];
    /** The most keys after which a `;` or `,` somewhere could be of use. */
    const lastRepeat = (slot: number): number => {
      if (!bounds) return Infinity;
      const known = mosts[slot];
      if (known !== undefined) return known - 1;
      const char = finds[slot]?.char ?? "";
      heres[slot] = bounds.byLine.get(char);
      return (mosts[slot] = bounds.most.get(char) ?? 0) - 1;
    };
    /** Whether a `;` or `,` after `keys` keys to a base could be of use. */
    const repeatPays = (base: number, slot: number, keys: number): boolean => {
      // The bounds leave the window out, so they say nothing while it is
      // kept.
      if (tracked && keys < TRACKED_KEYS) return true;
      if (keys < lastRepeat(slot)) return true;
      // Any later, only on this line, before moving on.
      return !bounds || keys < (heres[slot]?.[lineOf[base] ?? 0] ?? 0);
    };

    let tracked = false;
    for (const id of from) {
      const place = paths.place[id] ?? 0;
      const base = Math.floor(place / tops);
      const top = place % tops;
      if (top !== untracked) tracked = true;
      const keys = paths.keystrokes[id] ?? 0;
      cheapest.page(top, bases.length)[base] = paths.cost[id] ?? 0;
      if (paths.slot[id] === 0) without.page(top, bases.length)[base] = keys;
      heap.push(paths.cost[id] ?? 0, id);
    }
    while (heap.size > 0) {
      const id = heap.pop();
      if (done[id]) continue;
      done[id] = true;
      const place = paths.place[id] ?? 0;
      const base = Math.floor(place / tops);
      const top = place % tops;
      const slot = paths.slot[id] ?? 0;
      const keys = paths.keystrokes[id] ?? 0;
      const cost = paths.cost[id] ?? 0;
      const most = maxKeys - keys;
      if (most <= 0) continue;

      const plain = this.plainFrom(base, most);
      const search = this.findFrom(base, most);
      const kept = top !== untracked;
      const repeats = this.repeatFrom(base, slot);
      const screen = kept ? this.screenEdges(base, top) : NO_EDGES;
      // Every base an edge goes to is known now.
      const count = bases.length;

      // Some edges lead to the same states from every state that shares the
      // base, for `f`-style ones, or the desired column. They lead nowhere
      // new once taken from such a state in no more keys.
      const foundPage = found.page(top, count);
      const foundBefore = foundPage[base] ?? UNREACHED;
      if (foundBefore === UNREACHED) foundPage[base] = keys;
      // Going by the desired column keeps the search, so that only holds
      // among states without one.
      let wantedBefore = UNREACHED;
      if (slot === 0) {
        const want = this.wantOf(base);
        const page = wanted.page(top, WANT_SLOTS);
        wantedBefore = page[want] ?? UNREACHED;
        if (wantedBefore === UNREACHED) page[want] = keys;
      }
      /**
       * Whether edges of `length` keys taken after `before` keys lead
       * nowhere new. They can lead somewhere new when the window was kept
       * then but is dropped now.
       */
      const skips = (before: number, length: number): boolean =>
        before !== UNREACHED &&
        (!kept ||
          keys + length <= TRACKED_KEYS ||
          before + length > TRACKED_KEYS);

      /** Whether no repeated search can be of use `length` keys from here. */
      const spent = (length: number): boolean =>
        slot !== 0 &&
        !(tracked && keys + length < TRACKED_KEYS) &&
        keys + length > lastRepeat(slot);

      /**
       * Takes the edges of `list` from `first` on of `length` keys, but for
       * those that others share when `skip` is set.
       */
      const take = (
        list: Edges,
        first: number,
        length: number,
        skip: boolean,
      ): number => {
        const { size, to: tos, step: steps, find, top: listTops } = list;
        const reach = keys + length;
        let e = first;
        while (e < size && (stepKeys[steps[e] ?? NONE] ?? 0) < length) e++;
        const toTops = listTops && reach <= TRACKED_KEYS ? listTops : null;
        const follow = kept && !listTops && reach <= TRACKED_KEYS;
        let toTop = untracked;
        let plainKeys = without.page(toTop, count);
        let leastCosts = cheapest.page(toTop, count);
        const loose = leastCosts;
        const after = follow && this.oneRow ? this.topsFrom(top) : null;
        for (; e < size; e++) {
          const step = steps[e] ?? 0;
          if (stepKeys[step] !== length) break;
          if (skip && (find || stepByWant[step])) continue;
          const to = tos[e] ?? 0;
          if (follow || toTops) {
            const next = toTops
              ? (toTops[e] ?? 0)
              : (after?.[lineOf[to] ?? 0] ?? this.topAfter(top, to));
            if (next !== toTop) {
              toTop = next;
              plainKeys = without.page(toTop, count);
              leastCosts = cheapest.page(toTop, count);
            }
          }
          const toSlot = !remember ? 0 : find ? (find[e] ?? 0) : slot;
          const toCost = cost + (stepCosts[step] ?? 0);
          const least = leastCosts[to] ?? MAX_COST;
          if (toSlot !== 0) {
            // Remembering a search is worth at most one key, two for till.
            const slack = finds[toSlot]?.till ? 2 : 1;
            if ((plainKeys[to] ?? UNREACHED) + slack <= reach) continue;
            if (least <= toCost && !repeatPays(to, toSlot, reach)) continue;
          }
          const toPlace = to * tops + toTop;
          const toId = paths.offer(toPlace, toSlot, toCost, reach, id, step);
          if (toId === NONE) continue;
          if (toSlot === 0) plainKeys[to] = reach;
          if (toCost < least) leastCosts[to] = toCost;
          // Keeping the window is worth no less than not.
          if (toCost < (loose[to] ?? MAX_COST)) loose[to] = toCost;
          heap.push(toCost, toId);
        }
        return e;
      };

      let p = 0;
      let s = 0;
      for (let length = 1; length <= most; length++) {
        // A state at least as cheap left from here, so only a repeated
        // search could still make this one better.
        const idle = skips(foundBefore, length);
        if (!(idle && spent(length)))
          p = take(plain, p, length, skips(wantedBefore, length));
        s = take(search, s, length, idle);
      }
      let e = 0;
      for (let length = 1; length <= most; length++)
        e = take(repeats, e, length, false);
      e = 0;
      for (let length = 1; length <= most; length++)
        if (!(skips(foundBefore, length) && spent(length)))
          e = take(screen, e, length, skips(wantedBefore, length));
    }
  }

  /**
   * The cheapest search to every cursor from the motions' states in
   * `paths`, added to it as a layer of their own. Returns those states.
   */
  private searchLayer(paths: Paths, maxKeys: number): number[] {
    this.patterns ??= new SearchPatterns(this.lines);
    const patterns = this.patterns;
    const { tops, untracked } = this;
    const { cells, cellOf } = this.atlas;
    // The cheapest motion state at each cursor, with keys left to search.
    const best = new Float64Array(patterns.size).fill(Infinity);
    const bestId = new Int32Array(patterns.size).fill(NONE);
    const indexes = cells.map(({ line, col }) => patterns.index(line, col));
    for (let id = 0; id < paths.size; id++) {
      if ((paths.keystrokes[id] ?? 0) + MIN_SEARCH > maxKeys) continue;
      const base = Math.floor((paths.place[id] ?? 0) / tops);
      const at = indexes[cellOf[base] ?? 0] ?? NONE;
      const cost = paths.cost[id] ?? 0;
      if (at < 0 || cost >= (best[at] ?? Infinity)) continue;
      best[at] = cost;
      bestId[at] = id;
    }
    const cheapest = new RangeMin(best);
    const added: number[] = [];
    paths.startLayer();
    for (let target = 0; target < patterns.size; target++) {
      let found: {
        from: number;
        cost: number;
        command: "/" | "?";
        match: PatternMatch;
      } | null = null;
      for (const command of this.searches) {
        for (const match of patterns.at(target)) {
          if (match.keys > maxKeys) break;
          const typed =
            match.keys * KEY_WEIGHT + COMMAND_WEIGHT + COMMANDS[command].rank;
          // Longer texts only cost more, from wherever they are typed.
          if (found && found.cost <= typed) break;
          const from = cheapest.cyclic(
            command === "/" ? match.before : target + 1,
            command === "/" ? target : match.after + 1,
            target,
          );
          const source = bestId[from] ?? NONE;
          if (from < 0 || source === NONE) continue;
          if ((paths.keystrokes[source] ?? 0) + match.keys > maxKeys) continue;
          const cost = (paths.cost[source] ?? 0) + typed;
          if (found && found.cost <= cost) continue;
          found = { from: source, cost, command, match };
        }
      }
      if (!found) continue;
      const { line, col } = patterns.position(target);
      const { command, match, from, cost } = found;
      const toBase = this.baseId(placedCursor(line, col));
      const keystrokes = (paths.keystrokes[from] ?? 0) + match.keys;
      const toTop =
        keystrokes > TRACKED_KEYS
          ? untracked
          : this.topAfter((paths.place[from] ?? 0) % tops, toBase);
      const step = this.searchStep(command, match);
      const place = toBase * tops + toTop;
      added.push(paths.offer(place, 0, cost, keystrokes, from, step));
    }
    return added;
  }

  /** The number of the step that searches for the text of `match`. */
  private searchStep(command: "/" | "?", match: PatternMatch): number {
    const key = `${command} ${match.text}`;
    let id = this.stepIds.get(key);
    if (id === undefined) {
      id = this.addStep({
        command,
        count0: 0,
        text: match.text,
        keys: [command, ...Array.from(match.text), "<CR>"],
        group: "search",
      });
      this.stepIds.set(key, id);
    }
    return id;
  }
}

/** A text a search can look for, and where it matches. */
interface PatternMatch {
  readonly text: string;
  /** How many keys type it, with the `/` or `?` and `<CR>`. */
  readonly keys: number;
  /**
   * The match before this one, in cursor order, wrapping around the
   * buffer. The same match when it is the only one.
   */
  readonly before: number;
  /** The match after this one, likewise. */
  readonly after: number;
}

/**
 * Characters a pattern can hold as they are: no backslash, `/`, `?` and
 * nothing 'magic' gives a meaning to.
 */
const LITERAL = /^[^\\/?.*[\]~^$\s]+$/u;

/**
 * Every literal text up to `MAX_PATTERN` characters at every cursor of a
 * text, with its neighbouring matches. Cursors are numbered in buffer order.
 */
class SearchPatterns {
  private readonly cells: { line: number; col: number }[] = [];
  private readonly ids = new Map<string, number>();
  private readonly matches: PatternMatch[][] = [];

  constructor(lines: readonly string[]) {
    lines.forEach((text, line) => {
      if (text === "") this.cells.push({ line, col: 0 });
      for (let col = 0; col < text.length; col = nextCol(text, col))
        this.cells.push({ line, col });
    });
    this.cells.forEach((cell, i) =>
      this.ids.set(`${cell.line}:${cell.col}`, i),
    );
    const starts = new Map<string, number[]>();
    this.cells.forEach(({ line, col }, i) => {
      const text = lines[line] ?? "";
      let end = col;
      for (let length = 1; length <= MAX_PATTERN; length++) {
        if (end >= text.length) break;
        end = nextCol(text, end);
        const pattern = text.slice(col, end);
        if (!LITERAL.test(pattern)) break;
        const list = starts.get(pattern) ?? [];
        list.push(i);
        starts.set(pattern, list);
      }
    });
    this.matches = this.cells.map(() => []);
    for (const [text, list] of starts) {
      if (this.overlaps(text, list)) continue;
      const keys = Array.from(text).length + 2;
      list.forEach((at, k) => {
        this.matches[at]?.push({
          text,
          keys,
          before: list[(k - 1 + list.length) % list.length] ?? at,
          after: list[(k + 1) % list.length] ?? at,
        });
      });
    }
    // Shorter texts first: cheaper, so later ones rarely win.
    for (const list of this.matches)
      list.sort((a, b) => a.text.length - b.text.length);
  }

  /** True when two matches of `text` share characters. */
  private overlaps(text: string, list: readonly number[]): boolean {
    for (let k = 1; k < list.length; k++) {
      const a = this.cells[list[k - 1] ?? 0];
      const b = this.cells[list[k] ?? 0];
      if (a && b && a.line === b.line && b.col < a.col + text.length)
        return true;
    }
    return false;
  }

  get size(): number {
    return this.cells.length;
  }

  index(line: number, col: number): number {
    return this.ids.get(`${line}:${col}`) ?? -1;
  }

  position(index: number): { line: number; col: number } {
    return this.cells[index] ?? { line: 0, col: 0 };
  }

  at(index: number): readonly PatternMatch[] {
    return this.matches[index] ?? [];
  }
}

/** The cheapest of any range of a fixed array (a sparse table). */
class RangeMin {
  private readonly table: Int32Array[] = [];

  constructor(private readonly values: Float64Array) {
    const n = values.length;
    const first = new Int32Array(n);
    for (let i = 0; i < n; i++) first[i] = i;
    this.table.push(first);
    for (let span = 1; 2 * span <= n; span *= 2) {
      const prev = this.table[this.table.length - 1] ?? first;
      const next = new Int32Array(n - 2 * span + 1);
      for (let i = 0; i < next.length; i++)
        next[i] = this.better(prev[i] ?? 0, prev[i + span] ?? 0);
      this.table.push(next);
    }
  }

  private better(a: number, b: number): number {
    return (this.values[b] ?? Infinity) < (this.values[a] ?? Infinity) ? b : a;
  }

  /** The index of the cheapest of `from` to `to` inclusive, or -1. */
  private range(from: number, to: number): number {
    if (from > to) return -1;
    const level = Math.floor(Math.log2(to - from + 1));
    const row = this.table[level];
    if (!row) return -1;
    const found = this.better(row[from] ?? 0, row[to - (1 << level) + 1] ?? 0);
    return (this.values[found] ?? Infinity) === Infinity ? -1 : found;
  }

  /** The cheapest of `from` to `to` inclusive but `skip`, or -1. */
  private around(from: number, to: number, skip: number): number {
    // A search from `skip` would not leave it.
    if (skip < from || skip > to) return this.range(from, to);
    return this.cheaper(this.range(from, skip - 1), this.range(skip + 1, to));
  }

  /** The cheaper of two indexes, either of which may be -1. */
  private cheaper(a: number, b: number): number {
    return a < 0 ? b : b < 0 ? a : this.better(a, b);
  }

  /**
   * The cheapest index from `from` up to before `to`, wrapping around the
   * end, never `skip`. When `from` is `to` that is every index but `skip`.
   */
  cyclic(from: number, to: number, skip: number): number {
    const n = this.values.length;
    const a = ((from % n) + n) % n;
    const b = ((to % n) + n) % n;
    if (a < b) return this.around(a, b - 1, skip);
    return this.cheaper(
      this.around(a, n - 1, skip),
      this.around(0, b - 1, skip),
    );
  }
}

/** The path to a reached state, as steps from the start. */
export function planTo(reached: ReachedStates, id: number): MovePlan {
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
export function bestByPosition(reached: ReachedStates): Map<string, number> {
  return new Map(
    reached.bestAtCells().map(({ line, col, id }) => [`${line}:${col}`, id]),
  );
}

/** What `solveMove` tries first: enough for most cells of most texts. */
const NEAR_KEYS = 5;

/** The fewest-keystroke plan from `start` to a position, or null. */
export function solveMove(
  solver: MovementSolver,
  start: CursorState,
  target: { line: number; col: number },
  maxKeys: number,
): MovePlan | null {
  // A plan found with few keys to spend costs the same as the best one with
  // more, though ties can go another way.
  for (const keys of new Set([Math.min(NEAR_KEYS, maxKeys), maxKeys])) {
    const reached = solver.explore(start, keys);
    const found = reached
      .bestAtCells()
      .find(({ line, col }) => line === target.line && col === target.col);
    if (found) return planTo(reached, found.id);
  }
  return null;
}
