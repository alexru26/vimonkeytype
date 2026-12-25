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
 * commands, then to the lower total preference rank (see `COMMANDS`).
 *
 * Searches (`/pat<CR>`, `?pat<CR>`) are a second layer. Once the motions
 * have found their best cost to every cursor, each target's cheapest search
 * comes from the cheapest cursor in the stretch of text from which the
 * pattern's next match is that target, and the motions go on from there.
 * Hints search for literal text without a count, never for text whose
 * matches overlap, and use no `n` or `N`: from a placed cursor a count
 * always types those as short.
 *
 * Three things keep it fast. A count that repeats one step (`3w`, `5j`) is a
 * walk along cached single steps. Commands that do not go by the cursor cell
 * itself are run once for what they do go by: the word for `*` and `#`, and
 * the desired column for `G` and `gg`. And a state that remembers a search is
 * dropped when the same cursor without one is reached cheaply enough: the
 * first `;` or `,` after it can be retyped as the search itself for one key
 * more (two for `t` and `T`, whose `;` skips an adjacent match like `2t`
 * does), so remembering never pays off by more than that.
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
} from "@/vim";
import { Editor, createState } from "@/vim/editor";
import { searchChar, type LastFind } from "@/vim/motions";
import { runNormal } from "@/vim/normal";
import { lineRows, updateTopline, validateCursor } from "@/vim/screen";
import { findIdent } from "@/vim/search";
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
const ITERATED_INDEX = [...ITERATED];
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
const REPEAT_FIND = new Set<NormalCommand>([";", ","]);
const NO_EDGES: Edges = {
  size: 0,
  to: new Int32Array(0),
  find: new Int32Array(0),
  step: new Int32Array(0),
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
/** Screen commands whose target the window alone decides. */
const WINDOW_COMMANDS = new Set<NormalCommand>(["H", "M", "L"]);
/** Above every count in `SCREEN_COUNTS`, for keys of `H`, `M` and `L` runs. */
const MAX_SCREEN_COUNT = 32;
/** In Visual mode Neovim maps `*` and `#`, so hints leave them out there. */
const NOT_VISUAL = new Set<NormalCommand>(["*", "#"]);
/** The longest text a hint searches for. */
const MAX_PATTERN = 6;
/** Ids of states reached after a search: one layer above the motions. */
const SEARCHED = 2 ** 46;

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

/**
 * Edges between base states (cursor and desired column), packed, as long
 * texts have about a million: edge `e` goes to base `to[e]` by the step
 * numbered `step[e]`, sets search slot `find[e]` (-1 keeps the current one)
 * and, for a screen command, leaves the window at `top[e]` (other commands
 * only move the cursor, and the window follows it). Shortest first.
 */
interface Edges {
  readonly size: number;
  readonly to: Int32Array;
  readonly find: Int32Array;
  readonly step: Int32Array;
  readonly top: Int32Array | null;
}

/** An edge while a state's edges are collected. */
interface EdgeDraft {
  readonly to: number;
  readonly find: number;
  readonly step: number;
  readonly top?: number;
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
  /** States of searches that leave the window out, without a topline. */
  private readonly unwindowed = new Map<number, CursorState>();
  /** The current search keeps the window: its start had a topline. */
  private windowed = false;
  /** Remembered searches; slot 0 is none. */
  private readonly finds: (LastFind | null)[] = [null];
  private readonly findIds = new Map<string, number>();
  /** Edges of each base, known for steps up to `most` keys. */
  private readonly edgeCache = new Map<
    number,
    { edges: Edges; most: number }
  >();
  /** Every step an edge takes, made once: edges hold their number. */
  private readonly steps: MoveStep[] = [];
  private readonly stepCosts: number[] = [];
  private readonly stepKeys: number[] = [];
  private readonly stepIds = new Map<string, number>();
  /** Single steps of the iterated commands, keyed by base and command. */
  private readonly stepCache = new Map<number, number>();
  /** Where commands go, by command, count and what they go by. */
  private readonly sharedRuns = new Map<string, number>();
  /** The searches hints may use. */
  private readonly searches: readonly ("/" | "?")[];
  private patterns: SearchPatterns | null = null;
  /** The screen commands hints may use. */
  private readonly screen: readonly NormalCommand[];
  /** How many toplines states tell apart: 1 when the screen is not kept. */
  private readonly tops: number;
  /** The topline slot of a state whose window is no longer kept. */
  private readonly untracked: number;
  /** No line wraps, so each takes one row of the window. */
  private readonly oneRow: boolean;
  /** Where the window starts after a move, by topline and base reached. */
  private readonly topCache = new Map<number, number>();
  /** Screen command edges, by base and topline. */
  private readonly screenCache = new Map<number, Edges>();
  /**
   * Where `H`, `M` and `L` go, by command, count, window and desired
   * column, as `base * tops + topline`.
   */
  private readonly windowRuns = new Map<number, number>();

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
  }

  /** The number of the step that types `parsed`. */
  private stepId(parsed: ParsedCommand): number {
    const key = `${parsed.command} ${parsed.count0} ${parsed.char ?? ""}`;
    let id = this.stepIds.get(key);
    if (id === undefined) {
      const step = stepFor(parsed);
      id = this.steps.length;
      this.steps.push(step);
      this.stepCosts.push(stepCost(step));
      this.stepKeys.push(step.keys.length);
      this.stepIds.set(key, id);
    }
    return id;
  }

  /** Packs edges, shortest first, so a search out of keys stops early. */
  private pack(drafts: EdgeDraft[], screen = false): Edges {
    drafts.sort(
      (a, b) => (this.stepKeys[a.step] ?? 0) - (this.stepKeys[b.step] ?? 0),
    );
    const size = drafts.length;
    const edges = {
      size,
      to: new Int32Array(size),
      find: new Int32Array(size),
      step: new Int32Array(size),
      top: screen ? new Int32Array(size) : null,
    };
    drafts.forEach((draft, e) => {
      edges.to[e] = draft.to;
      edges.find[e] = draft.find;
      edges.step[e] = draft.step;
      if (edges.top) edges.top[e] = draft.top ?? 0;
    });
    return edges;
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

  /** The id of a base in a window from `top`, remembering search `slot`. */
  private nodeId(base: number, top: number, slot: number): number {
    return (base * this.tops + top) * FIND_SLOTS + slot;
  }

  /** The base, topline and search slot of a state id. */
  private parts(id: number): { base: number; top: number; slot: number } {
    const node = Math.floor(id / FIND_SLOTS);
    return {
      base: Math.floor(node / this.tops),
      top: node % this.tops,
      slot: id % FIND_SLOTS,
    };
  }

  /** The state for an id, made once and shared by every search. */
  private stateOf(id: number): CursorState {
    const cache = this.windowed ? this.states : this.unwindowed;
    let state = cache.get(id);
    if (state) return state;
    const { base: baseIndex, top, slot } = this.parts(id);
    const base = this.bases[baseIndex];
    if (!base) throw new Error(`Unknown state ${id}`);
    state = {
      ...base,
      lastFind: slot === 0 ? null : (this.finds[slot] ?? null),
    };
    if (this.windowed && top !== this.untracked)
      state = { ...state, topline: top };
    cache.set(id, state);
    return state;
  }

  /**
   * Where the window starts once the cursor reaches `base` from a window
   * that started at `top`: Neovim's `update_topline` after the command.
   */
  private topAfter(top: number, base: number): number {
    if (!this.windowed) return 0;
    if (top === this.untracked) return top;
    const state = this.bases[base];
    if (!state) throw new Error(`Unknown base ${base}`);
    if (this.oneRow) {
      // Every line takes one row, so `update_topline` leaves the window
      // alone while the cursor is 'scrolloff' lines inside it, or the
      // window cannot move that way.
      const { height, scrolloff: off } = this.editor.options;
      const line = state.line;
      const topOk = top === 0 || line >= top + off;
      const bottomOk =
        top + height >= this.lines.length || line <= top + height - 1 - off;
      if (topOk && bottomOk) return top;
    }
    const key = base * this.tops + top;
    const known = this.topCache.get(key);
    if (known !== undefined) return known;
    const editor = this.editor;
    editor.cursor = { line: state.line, col: state.col };
    editor.view = { ...editor.view, topline: top, valid: false };
    updateTopline(editor);
    validateCursor(editor);
    const result = editor.view.topline;
    this.topCache.set(key, result);
    return result;
  }

  /**
   * Edges of the screen commands from a base in a window from `top`, for
   * every count hints use, whatever keys are left: the cache is shared by
   * searches with different budgets.
   */
  private screenEdges(base: number, top: number): Edges {
    const key = base * this.tops + top;
    const cached = this.screenCache.get(key);
    if (cached) return cached;
    const state = this.bases[base];
    if (!state) throw new Error(`Unknown base ${base}`);
    const drafts: EdgeDraft[] = [];
    const seen = new Set<number>();
    for (const command of this.screen) {
      const limit = Math.min(
        hintCountLimit(command),
        SCREEN_COUNTS[command] ?? 1,
      );
      for (let count = 1; count <= Math.max(limit, 1); count++) {
        const parsed = { count0: count === 1 ? 0 : count, command };
        const { to, top: toTop } = this.screenRun(state, top, parsed);
        const node = to * this.tops + toTop;
        if (node === key || seen.has(node)) continue;
        seen.add(node);
        drafts.push({ to, top: toTop, find: -1, step: this.stepId(parsed) });
      }
    }
    const edges = this.pack(drafts, true);
    this.screenCache.set(key, edges);
    return edges;
  }

  /**
   * Where a screen command leaves the cursor and the window. `H`, `M` and
   * `L` go by the window and the desired column alone, not the cursor
   * line, so they are worked out once for every base that shares those.
   */
  private screenRun(
    state: CursorState,
    top: number,
    parsed: { count0: number; command: NormalCommand },
  ): { to: number; top: number } {
    const byWindow = WINDOW_COMMANDS.has(parsed.command);
    const want = state.setCurswant ? state.col : state.curswant;
    const command = ["H", "M", "L"].indexOf(parsed.command);
    const key =
      ((command * MAX_SCREEN_COUNT + parsed.count0) * this.tops + top) *
        WANT_SLOTS +
      (this.editor.options.startofline ? 0 : Math.min(want, WANT_SLOTS - 1));
    const known = byWindow ? this.windowRuns.get(key) : undefined;
    if (known !== undefined)
      return { to: Math.floor(known / this.tops), top: known % this.tops };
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
    const result = {
      to: this.baseId({
        line: editor.cursor.line,
        col: editor.cursor.col,
        curswant: editor.curswant,
        setCurswant: editor.setCurswant,
        lastFind: null,
      }),
      top: editor.view.topline,
    };
    if (byWindow) this.windowRuns.set(key, result.to * this.tops + result.top);
    return result;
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

  /** Where the word `*` and `#` search for from a state is, or null. */
  private wordAt(state: CursorState): string | null {
    const word = findIdent(this.lines[state.line] ?? "", state.col);
    return word && `${state.line}:${word.start}`;
  }

  /**
   * The base a command goes to, run once for all the states that share
   * `by`, which it goes by; null when it goes by the state itself.
   */
  private runToBase(
    state: CursorState,
    parsed: ParsedCommand,
    by: string | null = STARS.has(parsed.command) ? this.wordAt(state) : null,
  ): number {
    if (by === null) return this.baseId(this.run(state, parsed));
    const key = `${parsed.command}${parsed.count0}:${by}`;
    let to = this.sharedRuns.get(key);
    if (to === undefined) {
      to = this.baseId(this.run(state, parsed));
      this.sharedRuns.set(key, to);
    }
    return to;
  }

  /** One plain step of an iterated command from a base state, cached. */
  private single(base: number, command: NormalCommand): number {
    const key = base * 64 + ITERATED_INDEX.indexOf(command);
    let to = this.stepCache.get(key);
    if (to === undefined) {
      const state = this.bases[base];
      if (!state) throw new Error(`Unknown base ${base}`);
      to = this.runToBase(state, { count0: 0, command });
      this.stepCache.set(key, to);
    }
    return to;
  }

  /**
   * Edges out of a base state for everything but `;` and `,`, cached: at
   * least those of up to `most` keys. Searches with little budget left
   * never pay for the long counts.
   */
  private baseEdges(base: number, most: number): Edges {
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
      if (ITERATED.has(command) && (!star || keyword)) {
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
      const once = { count0: 0, command };
      addBase(this.runToBase(state, once), -1, once);
      if (kind === "none" || limit === 0) continue;
      if (kind === "line") {
        const { setCurswant, curswant } = this.run(state, once);
        const want = setCurswant ? "" : String(curswant);
        // A count past the last line lands on it too, so stop there.
        const lines = Math.min(this.lines.length, 10 ** (most - length) - 1);
        for (let count = 1; count <= lines; count++) {
          const parsed = { count0: count, command };
          addBase(this.runToBase(state, parsed, want), -1, parsed);
        }
        continue;
      }
      // `$` and `g_` with a count go down count - 1 lines; sentence and
      // paragraph motions stop working once the count overshoots.
      let previous = base;
      for (let count = 2; count <= Math.min(MAX_COUNT, limit); count++) {
        const parsed = { count0: count, command };
        const toBase = this.runToBase(state, parsed);
        if (toBase === previous || toBase === base) break;
        addBase(toBase, -1, parsed);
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
            addBase(this.baseId(to), this.findId(find), parsed);
          }
        }
      }
    }

    const edges = this.pack(
      [...best.values()].map(({ to, find, parsed }) => ({
        to,
        find,
        step: this.stepId(parsed),
      })),
    );
    this.edgeCache.set(base, { edges, most });
    return edges;
  }

  /** `;` and `,` edges, which depend on the remembered search. */
  private repeatEdges(base: number, findSlot: number): Edges {
    const find = this.finds[findSlot];
    const state = this.bases[base];
    if (!find || !state) return NO_EDGES;
    const text = this.lines[state.line] ?? "";
    const occurrences = text.split(find.char).length - 1;
    const drafts: EdgeDraft[] = [];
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
        drafts.push({ to: toBase, find: -1, step: this.stepId(parsed) });
      }
    }
    return this.pack(drafts);
  }

  /**
   * Every state reachable from `start` in at most `maxKeys` keystrokes,
   * each with its best path. Keys are state ids.
   */
  explore(start: CursorState, maxKeys: number): Map<number, Reached> {
    const reached = new Map<number, Reached>();
    this.windowed = this.screen.length > 0 && start.topline !== undefined;
    const startId = this.nodeId(
      this.baseId(start),
      this.windowed ? Math.min(start.topline ?? 0, this.untracked - 1) : 0,
      this.findId(start.lastFind),
    );
    reached.set(startId, {
      state: this.stateOf(startId),
      cost: 0,
      keystrokes: 0,
      parent: null,
      step: null,
    });
    this.walk(reached, [startId], maxKeys, 0);
    if (this.searches.length > 0) {
      const landed = this.searchLayer(reached, maxKeys);
      if (landed.length > 0) this.walk(reached, landed, maxKeys, SEARCHED);
    }
    return reached;
  }

  /**
   * Dijkstra from the `from` states, which `reached` already holds, along
   * motion edges. `layer` is added to the ids of the states it reaches.
   */
  private walk(
    reached: Map<number, Reached>,
    from: readonly number[],
    maxKeys: number,
    layer: number,
  ): void {
    const done = new Set<number>();
    const heap = new MinHeap();
    for (const id of from) heap.push(reached.get(id)?.cost ?? 0, id);
    while (heap.size > 0) {
      const id = heap.pop();
      if (done.has(id)) continue;
      done.add(id);
      const node = reached.get(id);
      if (!node) continue;
      const { base, top, slot } = this.parts(id - layer);
      const most = maxKeys - node.keystrokes;
      const tracked = this.windowed && top !== this.untracked;
      const lists = [
        this.baseEdges(base, most),
        slot === 0 ? NO_EDGES : this.repeatEdges(base, slot),
        tracked ? this.screenEdges(base, top) : NO_EDGES,
      ];
      for (const edges of lists) {
        for (let e = 0; e < edges.size; e++) {
          const step = edges.step[e] ?? 0;
          const keystrokes = node.keystrokes + (this.stepKeys[step] ?? 0);
          // Edges are shortest first.
          if (keystrokes > maxKeys) break;
          const to = edges.to[e] ?? 0;
          const find = edges.find[e] ?? -1;
          const toSlot = find >= 0 ? find : slot;
          const toTop =
            keystrokes > TRACKED_KEYS
              ? this.untracked
              : edges.top
                ? (edges.top[e] ?? 0)
                : this.topAfter(top, to);
          if (toSlot !== 0) {
            // Remembering a search is worth at most one key, two for till.
            const without = reached.get(layer + this.nodeId(to, toTop, 0));
            const slack = this.finds[toSlot]?.till ? 2 : 1;
            if (without && without.keystrokes + slack <= keystrokes) continue;
          }
          const toId = layer + this.nodeId(to, toTop, toSlot);
          const cost = node.cost + (this.stepCosts[step] ?? 0);
          const known = reached.get(toId);
          if (known && known.cost <= cost) continue;
          reached.set(toId, {
            state: this.stateOf(toId - layer),
            cost,
            keystrokes,
            parent: id,
            step: this.steps[step] ?? null,
          });
          heap.push(cost, toId);
        }
      }
    }
  }

  /**
   * The cheapest search to every cursor from the motions' states in
   * `reached`, added to it one layer up. Returns the ids it added.
   */
  private searchLayer(
    reached: Map<number, Reached>,
    maxKeys: number,
  ): number[] {
    this.patterns ??= new SearchPatterns(this.lines);
    const patterns = this.patterns;
    // The cheapest motion state at each cursor, with keys left to search.
    const best = new Float64Array(patterns.size).fill(Infinity);
    const bestId = new Array<number>(patterns.size).fill(-1);
    for (const [id, node] of reached) {
      if (node.keystrokes + 3 > maxKeys) continue;
      const at = patterns.index(node.state.line, node.state.col);
      if (at < 0 || node.cost >= (best[at] ?? Infinity)) continue;
      best[at] = node.cost;
      bestId[at] = id;
    }
    const cheapest = new RangeMin(best);
    const added: number[] = [];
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
          if (from < 0) continue;
          const source = reached.get(bestId[from] ?? -1);
          if (!source || source.keystrokes + match.keys > maxKeys) continue;
          const cost = source.cost + typed;
          if (found && found.cost <= cost) continue;
          found = { from: bestId[from] ?? -1, cost, command, match };
        }
      }
      if (!found) continue;
      const { line, col } = patterns.position(target);
      const source = reached.get(found.from);
      if (!source) continue;
      const { command, match } = found;
      const step: MoveStep = {
        command,
        count0: 0,
        text: match.text,
        keys: [command, ...Array.from(match.text), "<CR>"],
        group: "search",
      };
      const toBase = this.baseId(placedCursor(line, col));
      const keystrokes = source.keystrokes + match.keys;
      const toTop =
        keystrokes > TRACKED_KEYS
          ? this.untracked
          : this.topAfter(source.state.topline ?? this.untracked, toBase);
      const id = SEARCHED + this.nodeId(toBase, toTop, 0);
      reached.set(id, {
        state: this.stateOf(id - SEARCHED),
        cost: found.cost,
        keystrokes,
        parent: found.from,
        step,
      });
      added.push(id);
    }
    return added;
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
