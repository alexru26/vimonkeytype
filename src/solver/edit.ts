/**
 * The edit solver: the fewest keystrokes that turn one text into another,
 * using only the allowed commands.
 *
 * A solution is a few segments, each a movement (from the movement solver)
 * followed by one editing command: an operator with its motion or text
 * object, a small edit like `x` or `J`, a put, a surround, `.`, or an insert
 * or Replace command with the text typed before `<Esc>`. Segments are
 * searched best first (Dijkstra) over whole editor states, and every
 * candidate runs in the real engine, so a solution always does what it
 * claims.
 *
 * Two rules keep the search small without losing the solutions tasks need.
 * A segment that changes the text but is not the last must bring it closer
 * to the target (edit distance), or keep the distance while moving text into
 * a register that a later put can use. And edits only start on the lines
 * around where the text still differs; only yanks and surrounds may start
 * anywhere.
 *
 * Ties between solutions of the same length go to the one with fewer
 * commands, then to the lower total preference rank, as for movement.
 */
import { MAX_LINES } from "@/content/snippet";
import {
  COMMANDS,
  hintCountLimit,
  type GroupId,
  hintable,
} from "@/skills/catalog";
import {
  MOTIONS,
  OPERATORS,
  TEXT_OBJECTS,
  commandParts,
  parseNormal,
  type EditorOptions,
  type EditorState,
  type Key,
  type NormalCommand,
  type Position,
} from "@/vim";
import { SURROUND_REPEAT } from "@/vim/commands";
import { Editor, NO_SURROUND, createState } from "@/vim/editor";
import { anyKey, runStuffed } from "@/vim/normal";
import type { Registers, SurroundState } from "@/vim/state";
import { TextCache } from "./cache";
import {
  commonPrefix,
  commonSuffix,
  diffText,
  flatText,
  hunks,
  EditedDistance,
  occurrences,
  sameLines,
  type Hunk,
} from "./diff";
import {
  COMMAND_WEIGHT,
  KEY_WEIGHT,
  MovementSolver,
  bestByPosition,
  planTo,
  type CursorState,
  type MoveStep,
} from "./movement";
import {
  placesAround,
  surroundEdits,
  type Around,
  type SurroundEdit,
} from "./surround";

/** One command of a plan, as the keys that type it. */
export interface PlanStep {
  readonly keys: readonly Key[];
  /** The skill groups the command uses, for hints and the breakdown. */
  readonly groups: readonly GroupId[];
}

/** An editor state between commands, as the solver tracks it. */
export interface EditState {
  readonly lines: readonly string[];
  readonly cursor: CursorState;
  readonly registers: Registers;
  readonly redo: readonly Key[] | null;
  /** What `.` repeats when the last change was a surround. */
  readonly surround: SurroundState;
}

export interface EditPlan {
  readonly keystrokes: number;
  readonly steps: readonly PlanStep[];
  /** The cursor the plan ends with. */
  readonly end: CursorState;
}

/**
 * The shape of plans searched: one editing command; one repeated with `.`;
 * or a yank or delete then a put.
 */
export type PlanShape = "single" | "repeat" | "put";

export interface SolveLimits {
  /** No plan longer than this is searched for. */
  readonly maxKeys: number;
  readonly shape: PlanShape;
  /** For "repeat", the most edits: the first and its repeats. */
  readonly maxEdits?: number;
  /**
   * A group to practice: among plans of the fewest keys, one using it wins
   * over one with fewer commands or a lower rank.
   */
  readonly prefer?: GroupId;
  /**
   * The most commands the search may run before it gives up, for callers
   * that would rather drop a hard edit than wait for it. At most the
   * solver's own cap.
   */
  readonly maxRuns?: number;
}

/**
 * Taken off the cost of a segment that uses the preferred group: more than
 * any command count and rank, less than a key.
 */
export const PREFER_BONUS = 100_000;

/** The most edits each shape allows. */
function editLimit(limits: SolveLimits): number {
  switch (limits.shape) {
    case "single":
      return 1;
    case "put":
      return 2;
    case "repeat":
      return limits.maxEdits ?? 4;
  }
}

/** The longest text typed in one insert. */
const MAX_TYPED = 12;
/** The most keys of `<BS>`, `<C-w>` and `<C-u>` before typing. */
const MAX_ERASE_KEYS = 6;
const BRACKET_OBJECTS: ReadonlySet<string> = new Set(
  TEXT_OBJECTS.filter((o) => COMMANDS[o].group === "bracket-objects"),
);
/** The largest counts on what a surround is made around. */
const MAX_OPERAND_COUNT = 9;
const MAX_OBJECT_COUNT = 3;
/** Characters of context that place typed text in the target. */
const CONTEXT = 6;
const FIND_MOTIONS = new Set<string>(["f", "F", "t", "T"]);
/**
 * Motions operators never take in plans: searches and marks need text the
 * plans do not type, and `H`, `M` and `L` a window they do not keep.
 */
const UNPLANNED_MOTIONS = new Set<string>([
  "/",
  "?",
  "n",
  "N",
  "'",
  "`",
  "H",
  "M",
  "L",
]);
/** Motions that go on from the other end of the text, so may come closer. */
const WRAPPING_MOTIONS = new Set<string>(["*", "#"]);
const INSERTS = new Set<string>(["i", "a", "I", "A", "o", "O", "R"]);

/** A move step as a plan step. */
export function moveStep(step: MoveStep): PlanStep {
  return { keys: step.keys, groups: [step.group] };
}

/** The keys of a two-key command such as `gu`, or of a single key. */
function commandKeyList(command: string): Key[] {
  if (command.startsWith("<") || command.length === 1) return [command];
  return Array.from(command);
}

/** Groups and rank of the commands a normal-mode key sequence types. */
function describe(keys: readonly Key[]): { groups: GroupId[]; rank: number } {
  const result = parseNormal(keys, { surround: true });
  if (result.status !== "complete") return { groups: [], rank: 0 };
  const groups: GroupId[] = [];
  let rank = 0;
  for (const part of commandParts(result.parsed)) {
    const info = COMMANDS[part];
    rank += info.rank;
    if (info.group !== null && !groups.includes(info.group)) {
      groups.push(info.group);
    }
  }
  return { groups, rank };
}

/** Groups of keys typed in Insert or Replace mode. */
function typedGroups(keys: readonly Key[]): GroupId[] {
  return keys.some((k) => k === "<C-w>" || k === "<C-u>" || k === "<C-h>")
    ? ["insert-editing"]
    : [];
}

function registerText(registers: Registers): string | null {
  const name = registers.previous;
  if (name === null) return null;
  const register = registers.values[name];
  if (!register) return null;
  const text = register.lines.join("\n");
  return text === "" ? null : text;
}

function digits(count: number): Key[] {
  return count > 0 ? Array.from(String(count)) : [];
}

/** A typed character as a key; null when it cannot be typed as itself. */
function typedKey(ch: string): Key | null {
  if (ch === "\n" || ch === "\t") return null;
  return ch;
}

function typedKeys(text: string): Key[] | null {
  const keys: Key[] = [];
  for (const ch of text) {
    const key = typedKey(ch);
    if (key === null) return null;
    keys.push(key);
  }
  return keys;
}

/** The largest `n` with `text` equal to some string repeated `n` times. */
function repeats(text: string): { unit: string; count: number }[] {
  const found: { unit: string; count: number }[] = [];
  const chars = Array.from(text);
  for (let size = 1; size <= chars.length / 2; size++) {
    if (chars.length % size !== 0) continue;
    const unit = chars.slice(0, size).join("");
    if (unit.repeat(chars.length / size) === text) {
      found.push({ unit, count: chars.length / size });
    }
  }
  return found;
}

interface SearchNode {
  readonly kind: "node";
  readonly state: EditState;
  readonly cost: number;
  readonly keystrokes: number;
  readonly edits: number;
  readonly steps: readonly PlanStep[];
  readonly final: boolean;
}

/**
 * The commands of one exact length from a node, made only once the search
 * reaches their cost. So a plan of a few keys never pays for longer ones.
 */
interface Batch {
  readonly kind: "batch";
  readonly node: SearchNode;
  readonly expansion: Expansion;
  readonly length: number;
  readonly cost: number;
}

type HeapItem = SearchNode | Batch;

class Heap {
  private readonly items: HeapItem[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: HeapItem): void {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const p = items[parent];
      if (!p || before(p, item)) break;
      items[i] = p;
      i = parent;
    }
    items[i] = item;
  }

  pop(): HeapItem | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (!last || items.length === 0) return top;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= items.length) break;
      const r = l + 1;
      const left = items[l];
      const right = items[r];
      const child = right && left && before(right, left) ? r : l;
      const c = items[child];
      if (!c || before(last, c)) break;
      items[i] = c;
      i = child;
    }
    items[i] = last;
    return top;
  }
}

/** Heap order: by cost, and at equal cost a finished plan first. */
function before(a: HeapItem, b: HeapItem): boolean {
  if (a.cost !== b.cost) return a.cost < b.cost;
  return a.kind === "node" && a.final;
}

/** Where a segment's command can start: a cursor reached by a movement. */
interface Spot {
  readonly cursor: CursorState;
  readonly steps: readonly PlanStep[];
  readonly keys: number;
  readonly cost: number;
  /** Any edit may start here; otherwise only yanks and surrounds. */
  readonly near: boolean;
}

/** A finished segment: the state after it and how it was typed. */
interface Segment {
  readonly state: EditState;
  readonly steps: readonly PlanStep[];
  readonly keys: number;
  readonly cost: number;
  readonly final: boolean;
}

/**
 * What a command does to the text, which rules out many commands as the
 * last edit: a case change cannot finish a task that deletes text.
 */
type EditKind =
  | "delete"
  | "change"
  | "case"
  | "indent"
  | "join"
  | "replace"
  | "put"
  | "open"
  | "insert"
  | "number"
  | "other";

const OPERATOR_KINDS: Readonly<Record<string, EditKind>> = {
  d: "delete",
  c: "change",
  y: "other",
  "g~": "case",
  gu: "case",
  gU: "case",
  ">": "indent",
  "<": "indent",
};

const SINGLE_KINDS: Readonly<Record<string, EditKind>> = {
  x: "delete",
  X: "delete",
  D: "delete",
  C: "change",
  s: "change",
  S: "change",
  Y: "other",
  J: "join",
  gJ: "join",
  p: "put",
  P: "put",
  "~": "case",
  ".": "other",
  "<C-a>": "number",
  "<C-x>": "number",
  r: "replace",
  i: "insert",
  a: "insert",
  I: "insert",
  A: "insert",
  o: "open",
  O: "open",
  R: "change",
};

/** A flat-text range `[start, end)` a command may change. */
type Region = readonly [
  start: number,
  end: number,
  /** Bounds on how many characters a delete over it removes. */
  minDeleted: number,
  maxDeleted: number,
];

/** Motions an operator always works on whole lines with. */
const LINEWISE_MOTIONS = new Set(["j", "k", "+", "-", "<CR>", "G", "gg"]);

/**
 * Whole lines `first` to `last` with a line break: what `dd` deletes, and
 * at least what `cc` changes (it keeps the indent).
 */
function wholeLines(
  context: SegmentContext,
  first: number,
  last: number,
): Region {
  const lines = context.state.lines;
  const top = Math.min(first, lines.length - 1);
  const bottom = Math.min(last, lines.length - 1);
  const start = context.starts[top] ?? 0;
  const end = (context.starts[bottom] ?? 0) + (lines[bottom] ?? "").length + 1;
  const indent =
    (lines[top] ?? "").length - (lines[top] ?? "").trimStart().length;
  return [start, end, Math.max(0, end - start - 1 - indent), end - start];
}

/**
 * Whether an edit of `kind` over `region` could turn `[start, end)` of the
 * text into what the target has there, `grow` characters longer.
 */
function fits(
  region: Region,
  kind: EditKind,
  start: number,
  end: number,
  grow: number,
  caseOnly: boolean,
  typed: number,
): boolean {
  const [from, to, minDeleted, maxDeleted] = region;
  const slack = 2;
  if (from > start + slack || to < end - slack) return false;
  switch (kind) {
    case "delete":
      return -grow >= minDeleted && -grow <= maxDeleted;
    case "change":
      return grow + maxDeleted >= 0 && grow + minDeleted <= typed;
    case "case":
      return caseOnly;
    case "replace":
      return grow === 0;
    case "put":
    case "open":
      return grow > 0;
    default:
      return true;
  }
}

/**
 * Whether an edit over `region` removes more than any edit of its kind that
 * could be of use: more than the target is shorter where it differs, and
 * for a change more than what is typed makes up for.
 */
function tooMuch(
  context: SegmentContext,
  region: Region,
  kind: EditKind,
  typed: number,
): boolean {
  // A delete can also take text for a put to come.
  if (context.moves) return false;
  const [, , removed] = region;
  if (kind === "delete") return removed > context.shrinks;
  return kind === "change" && removed > context.shrinks + typed;
}

/**
 * A run of text that differs from the target: `[start, end)` of the text,
 * which the target has `grow` characters longer.
 */
interface Place {
  readonly start: number;
  readonly end: number;
  readonly grow: number;
  readonly caseOnly: boolean;
}

/** The most neighbouring differences one place may span. */
const PLACE_SPAN = 6;

/**
 * The places one edit could finish: each run of up to PLACE_SPAN
 * neighbouring differences, since one edit may change a word that only
 * partly differs, or several words.
 */
function places(text: string, target: string): Place[] {
  const parts: Hunk[] = hunks(text, target, false);
  const out: Place[] = [];
  for (let i = 0; i < parts.length; i++) {
    for (let j = i; j < Math.min(parts.length, i + PLACE_SPAN); j++) {
      const first = parts[i];
      const last = parts[j];
      if (!first || !last) continue;
      const before = text.slice(first.aStart, last.aEnd);
      const after = target.slice(first.bStart, last.bEnd);
      out.push({
        start: first.aStart,
        end: last.aEnd,
        grow: after.length - before.length,
        caseOnly: before.toLowerCase() === after.toLowerCase(),
      });
    }
  }
  return out;
}

/** A range with nothing known about how much a delete removes. */
function span(start: number, end: number): Region {
  return [start, end, 0, Infinity];
}

/**
 * A command template: its keys without a count, the largest count, and
 * (when known) a range covering everything it can change with a count.
 */
interface Template {
  readonly keys: readonly Key[];
  readonly maxCount: number;
  readonly kind: EditKind;
  /**
   * Null when the command always runs (a yank, `.`). The function gives
   * null when the command cannot work here (a text object not found).
   */
  readonly region: ((count: number) => Region | null) | null;
  /** A larger count that works never removes less, as `d9G` may after `d3G`. */
  readonly grows?: boolean;
}

/**
 * The first of `from` to `to` that `holds`, or `to + 1` when none does, given
 * that it holds for all numbers after that.
 */
function firstOf(
  from: number,
  to: number,
  holds: (n: number) => boolean,
): number {
  let [low, high] = [from, to + 1];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (holds(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** What expanding one node needs, made on its first batch. */
interface Expansion {
  readonly context: SegmentContext;
  spots: Spot[];
  /** Spots are known up to this many movement keys. */
  spotBudget: number;
  readonly window: { from: number; to: number };
  readonly remaining: number;
  /** The fewest keys the edit itself can take, typed text included. */
  readonly minEdit: number;
}

/** The most commands one solve may run, so no search can hang a task. */
const MAX_RUNS = 400_000;

/** A cache of movement solvers for texts, for `EditSolver`. */
export function movementCache(
  allowed: ReadonlySet<NormalCommand>,
  options?: EditorOptions,
): TextCache<MovementSolver> {
  return new TextCache(
    MAX_TEXT_LINES,
    (lines) => new MovementSolver(lines, allowed, options),
  );
}

/**
 * Lines of text whose movement is kept: enough for the tasks made ahead and
 * the one being typed, which may be solved again. A dozen short texts, or a
 * couple of long ones.
 */
const MAX_TEXT_LINES = 12 * MAX_LINES;

/**
 * Solves edits with one set of allowed commands. Movement on each text is
 * solved once and shared by every search on it.
 */
export class EditSolver {
  readonly options: EditorOptions | undefined;
  private readonly allowed: ReadonlySet<NormalCommand>;
  private readonly operators: string[];
  private readonly motions: string[];
  private readonly finds: string[];
  private readonly objects: string[];
  private readonly singles: string[];
  private readonly eraseKeys: Key[];
  private readonly puts: boolean;
  private readonly surrounds: ReadonlySet<SurroundEdit["op"]>;
  private readonly movers: TextCache<MovementSolver>;
  private readonly emptyRegisters: Registers;
  private runs = 0;
  private maxRuns = MAX_RUNS;
  private readonly templateCache = new WeakMap<Spot, Template[]>();

  /**
   * `movers` can be shared by solvers with the same commands whose options
   * differ only in what movement never reads, such as 'commentstring'.
   */
  constructor(
    allowed: ReadonlySet<NormalCommand>,
    options?: EditorOptions,
    movers = movementCache(allowed, options),
  ) {
    this.allowed = allowed;
    this.options = options;
    this.movers = movers;
    const usable = (c: string) =>
      allowed.has(c as NormalCommand) && hintable(c as NormalCommand);
    this.operators = OPERATORS.filter(usable);
    this.motions = MOTIONS.filter(
      (m) =>
        usable(m) &&
        !FIND_MOTIONS.has(m) &&
        !UNPLANNED_MOTIONS.has(m) &&
        m !== ";" &&
        m !== ",",
    );
    this.finds = MOTIONS.filter((m) => usable(m) && FIND_MOTIONS.has(m));
    this.objects = TEXT_OBJECTS.filter(usable);
    this.singles = (
      [
        "x",
        "X",
        "D",
        "C",
        "s",
        "S",
        "Y",
        "J",
        "gJ",
        "p",
        "P",
        "~",
        ".",
        "<C-a>",
        "<C-x>",
        "r",
        ...INSERTS,
      ] as const
    ).filter(usable);
    this.eraseKeys = ["<BS>"];
    if (allowed.has("i_<C-w>")) this.eraseKeys.push("<C-w>");
    if (allowed.has("i_<C-u>")) this.eraseKeys.push("<C-u>");
    this.puts = allowed.has("p") || allowed.has("P");
    this.surrounds = new Set(
      options?.surround
        ? (["ys", "ds", "cs"] as const).filter((c) => allowed.has(c))
        : [],
    );
    this.emptyRegisters = createState([""], { line: 0, col: 0 }).registers;
  }

  /** The state a task starts in: nothing in the registers, nothing to repeat. */
  startState(lines: readonly string[], cursor: CursorState): EditState {
    return {
      lines,
      cursor,
      registers: this.emptyRegisters,
      redo: null,
      surround: NO_SURROUND,
    };
  }

  /**
   * The movement solver for a text with the same commands, shared with
   * every solve on that text.
   */
  movement(lines: readonly string[]): MovementSolver {
    return this.movers.get(lines);
  }

  /**
   * The best plan from `start` to a text equal to `target`, in normal mode,
   * or null when none fits the limits.
   */
  solve(
    start: EditState,
    target: readonly string[],
    limits: SolveLimits,
  ): EditPlan | null {
    const targetText = flatText(target);
    const heap = new Heap();
    const seen = new Map<string, number>();
    const bound = { cost: Infinity };
    // Batch costs are lower bounds on the segments they hold.
    const slack = limits.prefer ? PREFER_BONUS : 0;
    this.runs = 0;
    this.maxRuns = Math.min(MAX_RUNS, limits.maxRuns ?? MAX_RUNS);
    heap.push({
      kind: "node",
      state: start,
      cost: 0,
      keystrokes: 0,
      edits: 0,
      steps: [],
      final: sameLines(start.lines, target),
    });
    while (heap.size > 0) {
      const item = heap.pop();
      if (!item) break;
      if (item.kind === "node") {
        if (item.final) {
          return {
            keystrokes: item.keystrokes,
            steps: item.steps,
            end: item.state.cursor,
          };
        }
        const maxEdits = editLimit(limits);
        if (item.edits >= maxEdits) continue;
        const remaining = limits.maxKeys - item.keystrokes;
        if (remaining < 1) continue;
        const expansion = this.expansion(
          item,
          target,
          targetText,
          remaining,
          item.edits + 1 >= maxEdits,
          bound,
          item.edits === 0 ? null : limits.shape === "put" ? "put" : ".",
          limits.shape === "put",
          limits.prefer ?? null,
        );
        heap.push({
          kind: "batch",
          node: item,
          expansion,
          length: 1,
          cost: item.cost + KEY_WEIGHT - slack,
        });
        continue;
      }
      if (this.runs > this.maxRuns) break;
      const { node, expansion, length } = item;
      const out: Segment[] = [];
      this.batch(expansion, length, out);
      if (length < expansion.remaining) {
        heap.push({
          ...item,
          length: length + 1,
          cost: node.cost + (length + 1) * KEY_WEIGHT - slack,
        });
      }
      for (const segment of out) {
        const cost = node.cost + segment.cost;
        if (cost >= bound.cost) continue;
        const key = stateKey(segment.state);
        const known = seen.get(key);
        if (known !== undefined && known <= cost) continue;
        seen.set(key, cost);
        if (segment.final) bound.cost = cost;
        heap.push({
          kind: "node",
          state: segment.state,
          cost,
          keystrokes: node.keystrokes + segment.keys,
          edits: node.edits + 1,
          steps: [...node.steps, ...segment.steps],
          final: segment.final,
        });
      }
    }
    return null;
  }

  private expansion(
    node: SearchNode,
    target: readonly string[],
    targetText: string,
    remaining: number,
    lastEdit: boolean,
    bound: { cost: number },
    followUp: "." | "put" | null,
    putShape: boolean,
    prefer: GroupId | null,
  ): Expansion {
    const state = node.state;
    const text = flatText(state.lines);
    const starts: number[] = [];
    let offset = 0;
    for (const line of state.lines) {
      starts.push(offset);
      offset += line.length + 1;
    }
    const pre = commonPrefix(text, targetText);
    const shorter = Math.min(text.length, targetText.length);
    const base = createState(state.lines, state.cursor, this.options);
    const differing = lastEdit ? [] : places(text, targetText);
    const context: SegmentContext = {
      state,
      base,
      target,
      targetText,
      distances: new EditedDistance(text, targetText),
      places: differing,
      shrinks: lastEdit
        ? text.length - targetText.length
        : Math.max(...differing.map((place) => -place.grow)),
      lastEdit,
      followUp,
      moves: putShape && !lastEdit,
      prefer,
      baseCost: node.cost,
      bound,
      text,
      starts,
      pre,
      suffix: commonSuffix(text, targetText),
      spanEnd: text.length - commonSuffix(text, targetText, shorter - pre),
      caseOnly:
        text !== targetText && text.toLowerCase() === targetText.toLowerCase(),
      indentOnly:
        state.lines.length === target.length &&
        state.lines.every(
          (line, i) => line.trimStart() === (target[i] ?? "").trimStart(),
        ),
      approaches: new Map(),
      movement: this.movement(state.lines),
      regions: new Map(),
      // Only an edit made with nothing to follow or repeat it is a surround.
      surrounds:
        followUp === null && !putShape && this.surrounds.size > 0
          ? this.surroundsFor(text, targetText, lastEdit, differing)
          : [],
    };
    const window = diffWindow(state.lines, target);
    const expansion: Expansion = {
      context,
      spots: [],
      spotBudget: -1,
      window,
      remaining,
      minEdit: lastEdit && followUp === null ? this.minEdit(context) : 1,
    };
    return expansion;
  }

  /** The surrounds that could make the change, with where `ys` makes it. */
  private surroundsFor(
    text: string,
    target: string,
    lastEdit: boolean,
    differing: readonly Place[],
  ): PlannedSurround[] {
    const out: PlannedSurround[] = [];
    for (const edit of surroundEdits(text, target)) {
      const { op, left, right, times } = edit;
      if (!this.surrounds.has(op)) continue;
      if (op !== "ys") {
        out.push({ ...edit, around: [] });
        continue;
      }
      let around: Around[] = [];
      if (lastEdit) {
        // With a count the delimiters go in each other.
        const pre = commonPrefix(text, target);
        const end = text.length - commonSuffix(text, target);
        around = placesAround(
          text,
          target,
          left.repeat(times),
          right.repeat(times),
          pre,
          Math.max(end, 0),
        );
      } else {
        // The first of several, around any text the target has it around.
        for (const place of differing) {
          for (let by = 0; by <= left.length; by++) {
            for (let past = 0; past <= right.length; past++) {
              const from = place.start - by;
              const to = place.end + past;
              if (from < 0 || to > text.length) continue;
              if (around.some((a) => a.from === from && a.to === to)) continue;
              if (target.includes(left + text.slice(from, to) + right))
                around.push({ from, to });
            }
          }
        }
      }
      if (around.length > 0)
        out.push({ ...edit, times: lastEdit ? times : 1, around });
    }
    return out;
  }

  /**
   * A lower bound on the keys of an edit that alone turns the text into the
   * target. Typing text takes the text, a command to start and `<Esc>`;
   * only a few commands change text without typing it.
   */
  private minEdit(context: SegmentContext): number {
    const typing = this.minTyping(context);
    return context.surrounds.reduce(
      (least, { op, keys }) =>
        Math.min(least, keys.length + (op === "ys" ? 3 : 2)),
      typing,
    );
  }

  private minTyping(context: SegmentContext): number {
    if (context.caseOnly || context.indentOnly) return 1;
    const { registers, redo } = context.state;
    if (redo !== null && this.singles.includes(".")) return 1;
    if (this.puts && registers.previous !== null) return 1;
    // Blanks and line breaks may come free: from `o`, autoindent, `J` or
    // an indent. Only the rest has to be typed.
    let inserted = "";
    for (const part of diffText(context.text, context.targetText)) {
      if (part.kind === "insert") inserted += part.text.replace(/\s/g, "");
    }
    // Deleting, joining, or `<C-a>` and `<C-x>` changing a number.
    if (inserted === "" || /^[\d-]*$/.test(inserted)) return 1;
    // `r`, with a count for one character repeated.
    if (new Set(inserted).size === 1) return 2;
    return inserted.length + 2;
  }

  /** Makes sure spots up to `keys` movement keys are known. */
  private ensureSpots(expansion: Expansion, keys: number): void {
    const most = expansion.remaining - expansion.minEdit;
    if (expansion.spotBudget >= Math.min(keys, most)) return;
    const budget = Math.min(most, Math.max(keys, expansion.spotBudget * 2, 2));
    expansion.spots = this.spots(
      expansion.context.state,
      budget,
      expansion.window,
      // A yank is of use anywhere, and a surround around the cursor may
      // have its sides many lines away.
      this.puts || expansion.context.surrounds.length > 0,
    );
    expansion.spotBudget = budget;
  }

  /**
   * Cursors reachable in up to `budget` keys, cheapest first. `far` asks for
   * those away from the lines that differ too.
   */
  private spots(
    state: EditState,
    budget: number,
    window: { from: number; to: number },
    far: boolean,
  ): Spot[] {
    const solver = this.movement(state.lines);
    const reached = solver.explore(state.cursor, Math.max(0, budget));
    const spots: Spot[] = [];
    for (const id of bestByPosition(reached).values()) {
      const node = reached.get(id);
      if (!node) continue;
      const near =
        node.state.line >= window.from && node.state.line <= window.to;
      if (!near && !far) continue;
      const plan = planTo(reached, id);
      let cost = 0;
      for (const step of plan.steps) {
        cost +=
          step.keys.length * KEY_WEIGHT +
          COMMAND_WEIGHT +
          COMMANDS[step.command].rank;
      }
      spots.push({
        cursor: node.state,
        steps: plan.steps.map(moveStep),
        keys: plan.keystrokes,
        cost,
        near,
      });
    }
    spots.sort((a, b) => a.cost - b.cost);
    return spots;
  }

  /** Runs every command whose movement and keys total exactly `length`. */
  private batch(expansion: Expansion, length: number, out: Segment[]): void {
    const { context } = expansion;
    this.ensureSpots(expansion, length - 1);
    // The edit takes at least `minEdit` keys, typed text included.
    const most = expansion.remaining - expansion.minEdit;
    for (const spot of expansion.spots) {
      if (spot.keys >= length || spot.keys > most) break;
      if (context.baseCost + spot.cost >= context.bound.cost) continue;
      const size = length - spot.keys;
      const left = expansion.remaining - spot.keys;
      for (const keys of this.commands(context, spot, size, left)) {
        // A batch cut short may miss its best command, so it gives none.
        if (this.runs > this.maxRuns) {
          out.length = 0;
          return;
        }
        this.run(context, spot, keys, left, out);
      }
    }
  }

  /** The command templates that may start at a spot. */
  private templates(context: SegmentContext, spot: Spot): Template[] {
    const lines = context.state.lines;
    const row = spot.cursor.line;
    const line = lines[row] ?? "";
    const linesBelow = lines.length - row;
    const at = (context.starts[row] ?? 0) + spot.cursor.col;
    const lineStart = (n: number) =>
      context.starts[Math.min(n, lines.length - 1)] ?? 0;
    const lineEnd = (n: number) => {
      const r = Math.min(n, lines.length - 1);
      return lineStart(r) + (lines[r] ?? "").length;
    };
    const linesRegion = (from: number, count: number): Region =>
      wholeLines(context, from, from + count - 1);
    const out: Template[] = [];
    if (context.followUp !== null) {
      if (!spot.near) return out;
      const follow = context.followUp === "." ? ["."] : ["p", "P"];
      for (const single of follow) {
        if (!this.singles.includes(single)) continue;
        if (single === "." && context.state.redo === null) continue;
        if (single !== "." && context.state.registers.previous === null) {
          continue;
        }
        out.push({
          kind: single === "." ? "other" : "put",
          keys: [single],
          maxCount: 9,
          region: single === "." ? null : () => linesRegion(row, 1),
        });
      }
      return out;
    }
    const yanks = this.puts && context.moves;
    for (const op of this.operators) {
      const yank = op === "y";
      if (yank && !yanks) continue;
      if (!yank && !spot.near) continue;
      const opKeys = commandKeyList(op);
      const kind = OPERATOR_KINDS[op] ?? "other";
      // A yank changes no text, so it always runs.
      const region = (f: (count: number) => Region | null) => (yank ? null : f);
      // The operator doubled: `dd`, `>>`, `gUU`.
      out.push({
        keys: op.length === 2 ? [...opKeys, op.charAt(1)] : [...opKeys, op],
        maxCount: linesBelow,
        kind,
        grows: true,
        region: region((count) => linesRegion(row, count)),
      });
      for (const motion of this.motions) {
        const info = COMMANDS[motion as NormalCommand];
        const maxCount =
          info.count === "none" || info.count === "percent"
            ? 1
            : info.count === "line" || info.countsLines
              ? lines.length
              : hintCountLimit(motion as NormalCommand);
        out.push({
          keys: [...opKeys, ...commandKeyList(motion)],
          maxCount,
          kind,
          grows: info.count !== "line" && !WRAPPING_MOTIONS.has(motion),
          region: region((count) => {
            const found = this.motionRegion(
              context,
              spot,
              motion,
              undefined,
              count,
            );
            // `cw` works like `ce`, changing less than `dw` deletes.
            return found && op === "c" && (motion === "w" || motion === "W")
              ? ([found[0], found[1], 0, found[3]] as const)
              : found;
          }),
        });
      }
      for (const object of this.objects) {
        const info = COMMANDS[object as NormalCommand];
        out.push({
          keys: [...opKeys, ...Array.from(object)],
          maxCount: info.count === "none" ? 1 : 5,
          kind,
          region: region((count) =>
            this.objectRegion(context, spot, object, count),
          ),
        });
      }
      for (const find of this.finds) {
        for (const { char, count } of findTargets(
          line,
          spot.cursor.col,
          find,
        )) {
          // The count is fixed: the one that reaches this character.
          out.push({
            keys: [...digits(count === 1 ? 0 : count), ...opKeys, find, char],
            maxCount: 1,
            kind,
            region: region(() =>
              this.motionRegion(context, spot, find, char, count),
            ),
          });
        }
      }
    }
    out.push(...this.surroundTemplates(context, spot));
    if (!spot.near) return out;
    const fromCursor = (count: number): Region =>
      span(at, Math.min(lineEnd(row), at + 2 * count) + 1);
    const throughLines = (count: number): Region => {
      const end = lineEnd(row + count - 1);
      return [at, end + 1, end - at, end - at];
    };
    for (const single of this.singles) {
      const keys = commandKeyList(single);
      const kind = SINGLE_KINDS[single] ?? "other";
      switch (single) {
        case "x":
        case "s":
        case "~":
          out.push({ kind, keys, maxCount: 9, region: fromCursor });
          break;
        case "X":
          out.push({
            kind,
            keys,
            maxCount: 9,
            region: (count) =>
              span(Math.max(lineStart(row), at - 2 * count), at + 1),
          });
          break;
        case "D":
        case "C":
          out.push({ kind, keys, maxCount: linesBelow, region: throughLines });
          break;
        case "Y":
          if (yanks)
            out.push({ kind, keys, maxCount: linesBelow, region: null });
          break;
        case "S":
        case "J":
        case "gJ":
          out.push({
            kind,
            keys,
            maxCount: linesBelow,
            region: (count) => linesRegion(row, Math.max(count, 2)),
          });
          break;
        case "p":
        case "P":
          if (context.state.registers.previous === null) break;
          out.push({
            kind,
            keys,
            maxCount: 9,
            region: () => linesRegion(row, 1),
          });
          break;
        case ".":
          if (context.state.redo === null) break;
          out.push({ kind, keys, maxCount: 9, region: null });
          break;
        case "r":
          for (const ch of replaceChars(context, line)) {
            out.push({
              kind,
              keys: ["r", ch],
              maxCount: 9,
              region: fromCursor,
            });
          }
          break;
        case "<C-a>":
        case "<C-x>":
          out.push({
            kind,
            keys,
            maxCount: 1,
            region: () => linesRegion(row, 1),
          });
          for (const count of amounts(context, spot, single)) {
            if (count > 1) {
              out.push({
                kind,
                keys: [...digits(count), ...keys],
                maxCount: 1,
                region: () => linesRegion(row, 1),
              });
            }
          }
          break;
        case "o":
          out.push({
            kind,
            keys,
            maxCount: 1,
            region: () => span(lineEnd(row), lineEnd(row) + 1),
          });
          break;
        case "O":
          out.push({
            kind,
            keys,
            maxCount: 1,
            region: () => span(lineStart(row), lineStart(row) + 1),
          });
          break;
        case "R":
          out.push({
            kind,
            keys,
            maxCount: 1,
            region: () => span(at, lineEnd(row) + 1),
          });
          break;
        default:
          // i, a, I and A: text typed on this line, perhaps after erasing
          // back to its start. A count repeats the typed text, which typing
          // works out.
          out.push({
            kind,
            keys,
            maxCount: 1,
            region: () => linesRegion(row, 1),
          });
      }
    }
    return out;
  }

  /**
   * The surrounds at a spot. `ys` takes the operands whose region, without
   * blanks at its ends, is the text to surround.
   */
  private surroundTemplates(context: SegmentContext, spot: Spot): Template[] {
    const out: Template[] = [];
    const add = (edit: PlannedSurround, operand: readonly Key[] = []) =>
      out.push({
        kind: "other",
        keys: [...Array.from(edit.op), ...operand, ...edit.keys],
        maxCount: edit.times,
        region: null,
      });
    for (const edit of context.surrounds) {
      if (edit.op !== "ys") add(edit);
      const operands = new Map<string, Key[]>();
      for (const around of edit.around)
        for (const keys of this.operandsFor(context, spot, around))
          operands.set(keys.join(" "), keys);
      for (const keys of operands.values()) add(edit, keys);
    }
    return out;
  }

  /** The operands of `ys` at a spot that surround `[from, to)`. */
  private operandsFor(
    context: SegmentContext,
    spot: Spot,
    { from, to }: Around,
  ): Key[][] {
    const { text, starts, movement, state } = context;
    const { lines } = state;
    const { cursor } = spot;
    const offset = ({ line, col }: Position): number =>
      (starts[line] ?? 0) + col;
    const lineEnd = (line: number): number =>
      (starts[line] ?? 0) + (lines[line] ?? "").length;
    /** Only blanks are in `[a, b)`, which the plugin leaves out. */
    const blank = (a: number, b: number): boolean =>
      a <= b && text.slice(a, b).trim() === "";
    const covers = (a: number, b: number): boolean =>
      blank(a, from) && blank(to, b);
    /** A motion may or may not take the character it goes to. */
    const coversTo = (a: number, b: number): boolean =>
      covers(a, b) || (a <= b && covers(a, Math.min(b + 1, text.length)));
    const at = offset(cursor);
    const out: Key[][] = [];
    if (covers(starts[cursor.line] ?? 0, lineEnd(cursor.line))) out.push(["s"]);

    const takes = (motion: string, count: number, char?: string): boolean => {
      const there = movement.goesTo(
        cursor,
        motion as NormalCommand,
        count,
        char,
      );
      if (LINEWISE_MOTIONS.has(motion)) {
        const first = Math.min(cursor.line, there.line);
        const last = Math.max(cursor.line, there.line);
        return covers(starts[first] ?? 0, lineEnd(last));
      }
      const goal = offset(there);
      return coversTo(Math.min(at, goal), Math.max(at, goal));
    };
    // From inside the text only motions over whole lines and objects do.
    const atEnd = blank(at, from) || blank(to, at) || at + 1 === to;
    const wholeLines = this.isWholeLines(context, { from, to });
    for (const motion of this.motions) {
      if (LINEWISE_MOTIONS.has(motion) ? !wholeLines : !atEnd) continue;
      const info = COMMANDS[motion as NormalCommand];
      const most =
        info.count === "repeat" ? hintCountLimit(motion as NormalCommand) : 1;
      for (let count = 1; count <= Math.min(most, MAX_OPERAND_COUNT); count++) {
        if (takes(motion, count))
          out.push([
            ...digits(count === 1 ? 0 : count),
            ...commandKeyList(motion),
          ]);
      }
    }
    if (atEnd) {
      const line = lines[cursor.line] ?? "";
      for (const find of this.finds)
        for (const { char, count } of findTargets(line, cursor.col, find))
          if (takes(find, count, char))
            out.push([...digits(count === 1 ? 0 : count), find, char]);
    }
    // An object is around the cursor, which can be on its last bracket or
    // tag, or after it: a bracket's on any line, a string's on the same one.
    if (at >= to && !/^\s*(<\/[^>]*)?$/.test(text.slice(to, at))) return out;
    const later = lineEnd(cursor.line) < from;
    for (const object of this.objects) {
      if (later && !BRACKET_OBJECTS.has(object)) continue;
      const info = COMMANDS[object as NormalCommand];
      const most = info.count === "none" ? 1 : MAX_OBJECT_COUNT;
      for (let count = 1; count <= most; count++) {
        const region = this.objectRegion(context, spot, object, count);
        if (!region) break;
        if (covers(region[0], region[1] - 1))
          out.push([...digits(count === 1 ? 0 : count), ...Array.from(object)]);
      }
    }
    return out;
  }

  /** Whether only blanks are next to `[from, to)` on its lines. */
  private isWholeLines(
    { text }: SegmentContext,
    { from, to }: Around,
  ): boolean {
    const start = from === 0 ? 0 : text.lastIndexOf("\n", from - 1) + 1;
    const next = text.indexOf("\n", to);
    const end = next < 0 ? text.length : next;
    return (
      text.slice(start, from).trim() === "" && text.slice(to, end).trim() === ""
    );
  }

  /** Whether a command of this kind can be the last edit. */
  private canFinish(context: SegmentContext, kind: EditKind): boolean {
    if (!context.lastEdit) return true;
    const length = context.targetText.length - context.text.length;
    const lines = context.target.length - context.state.lines.length;
    switch (kind) {
      case "delete":
        return length < 0;
      case "case":
        return context.caseOnly;
      case "indent":
        return context.indentOnly;
      case "join":
        return lines < 0;
      case "replace":
        return length === 0;
      case "put":
        return length > 0;
      case "open":
        return lines > 0;
      case "number":
        return lines === 0;
      case "other":
        // A yank changes nothing; `.` may do anything.
        return true;
      default:
        return true;
    }
  }

  private feasible(
    context: SegmentContext,
    region: Region,
    kind: EditKind,
    typed: number,
  ): boolean {
    if (context.lastEdit) {
      return fits(
        region,
        kind,
        context.pre,
        context.text.length - context.suffix,
        context.targetText.length - context.text.length,
        context.caseOnly,
        typed,
      );
    }
    // An edit before the last finishes one place that differs, or (with a
    // put to come) moves text from around one.
    for (const place of context.places) {
      if (
        fits(
          region,
          kind,
          place.start,
          place.end,
          place.grow,
          place.caseOnly,
          typed,
        )
      ) {
        return true;
      }
    }
    if (!context.moves) return false;
    const [start, end] = region;
    return start <= context.spanEnd + 2 && end >= context.pre - 2;
  }

  /**
   * A range covering what an operator with `motion` changes: from the
   * cursor to where the motion alone goes, and whole lines when it leaves
   * the line.
   */
  private motionRegion(
    context: SegmentContext,
    spot: Spot,
    motion: string,
    char: string | undefined,
    count: number,
  ): Region | null {
    const from = spot.cursor;
    const to = context.movement.goesTo(
      from,
      motion as NormalCommand,
      count,
      char,
    );
    const starts = context.starts;
    let region: Region;
    if (to.line === from.line) {
      const a = (starts[from.line] ?? 0) + Math.min(from.col, to.col);
      const b = (starts[from.line] ?? 0) + Math.max(from.col, to.col);
      // Exclusive or inclusive of the last character, which may be two
      // code units.
      region = [a, b + 2, b - a, b - a + 2];
    } else {
      const first = Math.min(from.line, to.line);
      const last = Math.max(from.line, to.line);
      if (LINEWISE_MOTIONS.has(motion)) {
        region = wholeLines(context, first, last);
      } else {
        // A charwise motion over lines deletes what it moved over, give or
        // take its last character and line break, unless it becomes
        // linewise and takes whole lines.
        const a = (starts[from.line] ?? 0) + from.col;
        const b = (starts[to.line] ?? 0) + to.col;
        const lo = starts[first] ?? 0;
        const hi =
          (starts[last] ?? 0) + (context.state.lines[last] ?? "").length + 1;
        region = [lo, hi, Math.max(0, Math.abs(b - a) - 1), hi - lo];
      }
    }
    return region;
  }

  /** The exact range of a text object, found by yanking it. */
  private objectRegion(
    context: SegmentContext,
    spot: Spot,
    object: string,
    count: number,
  ): Region | null {
    const key = `o${spot.cursor.line}:${spot.cursor.col}:${object}:${count}`;
    const cached = context.regions.get(key);
    if (cached !== undefined) return cached;
    this.runs++;
    const editor = this.editorAt(context, spot.cursor);
    for (const k of [
      ...digits(count === 1 ? 0 : count),
      "y",
      ...Array.from(object),
    ]) {
      press(editor, k);
    }
    let region: Region | null = null;
    const register = editor.registers.previous
      ? editor.registers.values[editor.registers.previous]
      : undefined;
    if (editor.registers !== context.state.registers && register) {
      const length = register.lines.join("\n").length;
      const row = editor.cursor.line;
      const start =
        register.type === "line"
          ? (context.starts[row] ?? 0)
          : (context.starts[row] ?? 0) +
            // From the line break on, the cursor cannot be on the start.
            (register.lines.length > 1 && register.lines[0] === ""
              ? (editor.lines[row] ?? "").length
              : editor.cursor.col);
      region =
        register.type === "line"
          ? [start, start + length + 1, 0, length + 1]
          : [start, start + length + 1, length, length];
    }
    context.regions.set(key, region);
    return region;
  }

  /** The commands at a spot that take exactly `size` keys. */
  private *commands(
    context: SegmentContext,
    spot: Spot,
    size: number,
    left: number,
  ): Generator<Key[]> {
    let templates = this.templateCache.get(spot);
    if (!templates) {
      templates = this.templates(context, spot);
      this.templateCache.set(spot, templates);
    }
    for (const { keys, maxCount, region, kind, grows } of templates) {
      if (!this.canFinish(context, kind)) continue;
      const extra = size - keys.length;
      // Typed text and `<Esc>` must fit in what is left.
      const typed = Math.min(MAX_TYPED, left - size - 1);
      if (extra < 0) continue;
      if (extra === 0) {
        const range = region?.(1);
        if (
          region === null ||
          (range && this.feasible(context, range, kind, typed))
        )
          yield [...keys];
        continue;
      }
      if (maxCount < 2 || /^\d/.test(keys[0] ?? "")) continue;
      const low = Math.max(2, 10 ** (extra - 1));
      const high = Math.min(maxCount, 10 ** extra - 1);
      for (let count = low; count <= high; count++) {
        if (region === null) {
          yield [...digits(count), ...keys];
          continue;
        }
        // A text object that fails has no range, and never runs.
        const range = region(count);
        if (!range) continue;
        if (this.feasible(context, range, kind, typed))
          yield [...digits(count), ...keys];
        else if (grows && tooMuch(context, range, kind, typed)) {
          // So do larger counts, up to one the motion fails with, if any,
          // which then removes nothing.
          count =
            firstOf(count + 1, high, (n) => {
              const other = region(n);
              return !other || !tooMuch(context, other, kind, typed);
            }) - 1;
        }
      }
    }
  }

  /** Runs `keys` from a spot and records any useful segment. */
  private run(
    context: SegmentContext,
    spot: Spot,
    keys: Key[],
    left: number,
    out: Segment[],
  ): void {
    this.runs++;
    const editor = this.editorAt(context, spot.cursor);
    for (const [i, key] of keys.entries()) {
      // Without its surround, the keys left would run as other commands.
      if (i > 0 && editor.mode === "normal" && editor.pending.length === 0)
        return;
      press(editor, key);
    }
    if (editor.mode !== "normal") {
      this.typeInto(context, spot, keys, editor, left - keys.length, out);
      return;
    }
    if (editor.pending.length > 0) return;
    if (
      sameLines(editor.lines, context.state.lines) &&
      editor.registers === context.state.registers
    ) {
      return;
    }
    this.record(context, spot, editor, [keys], out);
  }

  /**
   * Finishes an insert or Replace command: erases, types and leaves with
   * `<Esc>`, for every typed text that could reach or approach the target.
   */
  private typeInto(
    context: SegmentContext,
    spot: Spot,
    command: Key[],
    entered: Editor,
    left: number,
    out: Segment[],
  ): void {
    if (left < 1) return;
    const replace = entered.mode === "replace";
    // Erasing before typing, as few keys as each result takes.
    const erased: { keys: Key[]; editor: Editor }[] = [
      { keys: [], editor: entered },
    ];
    // Erasing only pays when what is before the cursor must go: then erase
    // back to where the line matches the target, in as few keys as each
    // stopping point takes. Retyping erased text never beats keeping it.
    const keep = replace ? null : keptColumn(entered, context.target);
    if (keep !== null && keep < entered.cursor.col) {
      const row = entered.cursor.line;
      const seenErase = new Set<string>([eraseKey(entered)]);
      for (let i = 0; i < erased.length; i++) {
        const from = erased[i];
        if (!from || from.keys.length >= Math.min(MAX_ERASE_KEYS, left - 1)) {
          continue;
        }
        if (from.keys.length > 0 && from.editor.cursor.col <= keep) continue;
        for (const key of this.eraseKeys) {
          const editor = new Editor(from.editor.toState());
          press(editor, key);
          if (editor.cursor.line !== row) continue;
          const id = eraseKey(editor);
          if (seenErase.has(id)) continue;
          seenErase.add(id);
          erased.push({ keys: [...from.keys, key], editor });
        }
      }
    }
    for (const { keys: eraseKeys, editor } of erased) {
      const budget = left - eraseKeys.length - 1;
      if (budget < 0) continue;
      const texts = new Set(exactTyped(editor, context.target, replace));
      if (!context.lastEdit) {
        for (const text of contextTyped(editor, context.targetText, replace)) {
          texts.add(text);
        }
      }
      for (const text of texts) {
        const typed = typedKeys(text);
        if (!typed || typed.length > budget) continue;
        const done = new Editor(editor.toState());
        for (const key of [...typed, "<Esc>"]) press(done, key);
        this.record(
          context,
          spot,
          done,
          [command, [...eraseKeys, ...typed, "<Esc>"]],
          out,
        );
        // A count repeats what was typed: `3ix<Esc>` for "xxx".
        if (eraseKeys.length > 0 || /^\d/.test(command[0] ?? "")) continue;
        for (const { unit, count } of repeats(text)) {
          const unitKeys = typedKeys(unit);
          if (!unitKeys) continue;
          const counted = [...digits(count), ...command];
          if (counted.length + unitKeys.length + 1 > left + command.length) {
            continue;
          }
          const again = this.editorAt(context, spot.cursor);
          for (const key of [...counted, ...unitKeys, "<Esc>"])
            press(again, key);
          this.record(
            context,
            spot,
            again,
            [counted, [...unitKeys, "<Esc>"]],
            out,
          );
        }
      }
    }
  }

  private editorAt(context: SegmentContext, cursor: CursorState): Editor {
    const editor = new Editor({
      ...context.base,
      cursor: { line: cursor.line, col: cursor.col },
    });
    editor.curswant = cursor.curswant;
    editor.setCurswant = cursor.setCurswant;
    editor.lastFind = cursor.lastFind;
    editor.registers = context.state.registers;
    editor.redo = context.state.redo;
    editor.surround = context.state.surround;
    return editor;
  }

  /** Keeps a finished segment if it reaches or approaches the target. */
  private record(
    context: SegmentContext,
    spot: Spot,
    editor: Editor,
    commands: Key[][],
    out: Segment[],
  ): void {
    if (editor.mode !== "normal" || editor.pending.length > 0) return;
    const final = sameLines(editor.lines, context.target);
    if (!final) {
      if (context.lastEdit) return;
      const linesChanged = !sameLines(editor.lines, context.state.lines);
      const after = flatText(editor.lines);
      // Text in a register helps only if the target has more of it.
      const usefulRegister =
        context.moves &&
        editor.registers !== context.state.registers &&
        neededInRegister(editor.registers, after, context.targetText);
      // Only a put may follow then, which needs something to bring back.
      if (context.moves && !usefulRegister) return;
      // An edit before the last must finish one place that differs, as a
      // change repeated with `.` does, or move text a put can use.
      if (linesChanged) {
        // Many commands make the same text.
        let useful = context.approaches.get(after);
        if (useful === undefined) {
          const { distances } = context;
          if (usefulRegister)
            useful = distances.of(after) <= distances.distance;
          else
            useful =
              distances.of(after) < distances.distance &&
              finishesPlace(context.text, after, context.targetText);
          context.approaches.set(after, useful);
        }
        if (!useful) return;
      } else if (!usefulRegister) {
        return;
      }
    }
    const steps: PlanStep[] = [...spot.steps];
    let cost = spot.cost;
    const [command, typed] = commands;
    if (command) {
      const { groups, rank } = describe(command);
      steps.push({ keys: command, groups });
      cost += command.length * KEY_WEIGHT + COMMAND_WEIGHT + rank;
    }
    if (typed) {
      steps.push({ keys: typed, groups: typedGroups(typed) });
      cost += typed.length * KEY_WEIGHT;
    }
    const prefer = context.prefer;
    if (prefer && steps.some((s) => s.groups.includes(prefer))) {
      cost -= PREFER_BONUS;
    }
    if (context.baseCost + cost >= context.bound.cost) return;
    out.push({
      state: {
        lines: editor.lines,
        cursor: {
          line: editor.cursor.line,
          col: editor.cursor.col,
          curswant: editor.curswant,
          setCurswant: editor.setCurswant,
          lastFind: editor.lastFind,
        },
        registers: editor.registers,
        redo: editor.redo,
        surround: editor.surround,
      },
      steps,
      keys: steps.reduce((n, s) => n + s.keys.length, 0),
      cost,
      final,
    });
  }
}

interface SegmentContext {
  readonly state: EditState;
  readonly base: EditorState;
  readonly target: readonly string[];
  readonly targetText: string;
  /** How far the text and edits of it are from the target. */
  readonly distances: EditedDistance;
  /** The places that still differ from the target, for an edit to finish. */
  readonly places: readonly Place[];

  /**
   * After a plan's first edit, only its follow-up may come: `.` for a
   * repeated change, a put after a yank or delete.
   */
  readonly followUp: "." | "put" | null;
  /** The most characters shorter the target is at one of the places. */
  readonly shrinks: number;
  /** The edit may move text into a register for a put to come. */
  readonly moves: boolean;
  readonly prefer: GroupId | null;
  /** No edit may follow, so only one that reaches the target counts. */
  readonly lastEdit: boolean;
  /** The cost of reaching `state`. */
  readonly baseCost: number;
  /** The cost of the best plan found so far. */
  readonly bound: { cost: number };
  /** The text as one string, and where each line starts in it. */
  readonly text: string;
  readonly starts: readonly number[];
  /** How much of the text already matches the target at each end. */
  readonly pre: number;
  readonly suffix: number;
  /** Where the differing part ends, with the ends not overlapping. */
  readonly spanEnd: number;
  /** Whether the text differs from the target only in case, or in indent. */
  readonly caseOnly: boolean;
  readonly indentOnly: boolean;
  /** Whether each text an edit made is closer to the target. */
  readonly approaches: Map<string, boolean>;
  /** Knows where motions alone go, to bound what operators change. */
  readonly movement: MovementSolver;
  readonly regions: Map<string, Region | null>;
  /** The surrounds that could make the edit. */
  readonly surrounds: readonly PlannedSurround[];
}

/** A surround to try, and for `ys` the text it could go around. */
interface PlannedSurround extends SurroundEdit {
  readonly around: readonly Around[];
}

export function press(editor: Editor, key: Key): void {
  anyKey(editor, key);
  runStuffed(editor);
}

function eraseKey(editor: Editor): string {
  return `${editor.cursor.line}:${editor.cursor.col}:${editor.text}`;
}

function stateKey(state: EditState): string {
  const register = registerText(state.registers) ?? "";
  return `${flatText(state.lines)}\u0000${state.cursor.line}:${state.cursor.col}\u0000${register}\u0000${state.redo?.join("") ?? ""}${surroundKey(state)}`;
}

/** What `.` repeats when the last change was a surround. */
function surroundKey({ redo, surround }: EditState): string {
  if (!redo?.includes(SURROUND_REPEAT)) return "";
  const { callback } = surround;
  return callback === "none"
    ? callback
    : callback + JSON.stringify(surround[callback]);
}

/**
 * Whether the target has more copies of the register's text than `text`
 * does, so a put could supply one.
 */
function neededInRegister(
  registers: Registers,
  text: string,
  target: string,
): boolean {
  const name = registers.previous;
  const register = name === null ? undefined : registers.values[name];
  if (!register) return false;
  const content = register.lines.join("\n");
  if (content === "") return false;
  if (register.type === "line") {
    const whole = `\n${content}\n`;
    return (
      occurrences(`\n${target}\n`, whole) > occurrences(`\n${text}\n`, whole)
    );
  }
  return occurrences(target, content) > occurrences(text, content);
}

/**
 * Whether the change from `before` to `after` took text out for a put to
 * bring back: the register holds text it removed where the target differs,
 * and the target has more copies of that text than `after` does.
 */
export function takenForPut(
  registers: Registers,
  before: string,
  after: string,
  target: string,
): boolean {
  if (!neededInRegister(registers, after, before)) return false;
  if (!neededInRegister(registers, after, target)) return false;
  const start = commonPrefix(before, after);
  const end =
    before.length -
    commonSuffix(before, after, Math.min(before.length, after.length) - start);
  return hunks(before, target, false).some(
    (hunk) => hunk.aStart < end && hunk.aEnd > start,
  );
}

/**
 * Whether the edit from `before` to `after` left what it changed matching
 * the target, as finishing one of several places that differ does.
 */
function finishesPlace(before: string, after: string, target: string): boolean {
  const start = commonPrefix(before, after);
  const end =
    after.length -
    commonSuffix(before, after, Math.min(before.length, after.length) - start);
  return hunks(after, target, false).every(
    (hunk) => hunk.aEnd < start || hunk.aStart > end,
  );
}

/** The lines around where `lines` still differs from `target`. */
function diffWindow(
  lines: readonly string[],
  target: readonly string[],
): { from: number; to: number } {
  let first = 0;
  while (
    first < lines.length &&
    first < target.length &&
    lines[first] === target[first]
  ) {
    first++;
  }
  let last = lines.length - 1;
  let t = target.length - 1;
  while (last >= first && t >= first && lines[last] === target[t]) {
    last--;
    t--;
  }
  return {
    from: Math.max(0, first - 1),
    to: Math.min(lines.length - 1, Math.max(first, last) + 1),
  };
}

/**
 * `f`/`t` arguments worth trying on a line: every character after (or for
 * `F` and `T` before) the cursor, with the count that reaches it.
 */
function findTargets(
  line: string,
  col: number,
  find: string,
): { char: string; count: number }[] {
  const chars = Array.from(line);
  // Columns of each character, as string indices.
  const starts: number[] = [];
  let at = 0;
  for (const ch of chars) {
    starts.push(at);
    at += ch.length;
  }
  const index = starts.findIndex((s) => s >= col);
  const cursor = index === -1 ? chars.length : index;
  const forward = find === "f" || find === "t";
  const seen = new Map<string, number>();
  const out: { char: string; count: number }[] = [];
  const order = forward
    ? chars.slice(cursor + 1)
    : chars.slice(0, cursor).reverse();
  for (const ch of order) {
    if (ch === "\t") continue;
    const count = (seen.get(ch) ?? 0) + 1;
    seen.set(ch, count);
    if (count > 9) continue;
    out.push({ char: ch, count });
  }
  return out;
}

/** Characters `r` may put: those of the target where the text differs. */
function replaceChars(context: SegmentContext, line: string): Key[] {
  const text = flatText(context.state.lines);
  const pre = commonPrefix(text, context.targetText);
  const window = context.targetText.slice(
    Math.max(0, pre - 2),
    pre + Math.max(12, line.length),
  );
  const chars = new Set<Key>();
  for (const ch of window) {
    if (ch === "\n") chars.add("<CR>");
    else if (ch !== "\t") chars.add(ch);
    if (chars.size >= 12) break;
  }
  return [...chars];
}

/** Counts for `<C-a>` or `<C-x>` that turn the number here into the target's. */
function amounts(
  context: SegmentContext,
  spot: Spot,
  command: string,
): number[] {
  const line = context.state.lines[spot.cursor.line] ?? "";
  const targetLine = context.target[spot.cursor.line];
  if (targetLine === undefined || targetLine === line) return [];
  let start = commonPrefix(line, targetLine);
  while (start > 0 && /[0-9-]/.test(line.charAt(start - 1))) start--;
  const number = /^-?\d+/;
  const from = number.exec(line.slice(start));
  const to = number.exec(targetLine.slice(start));
  if (!from || !to) return [];
  const delta = Number(to[0]) - Number(from[0]);
  if (!Number.isSafeInteger(delta) || delta === 0) return [];
  if (command === "<C-a>" && delta > 0) return [delta];
  if (command === "<C-x>" && delta < 0) return [-delta];
  return [];
}

/**
 * How much of the cursor line before the cursor can stay for the target, or
 * null when no typing on this line can reach the target.
 */
function keptColumn(editor: Editor, target: readonly string[]): number | null {
  const lines = editor.lines;
  if (lines.length !== target.length) return null;
  const row = editor.cursor.line;
  for (let i = 0; i < lines.length; i++) {
    if (i !== row && lines[i] !== target[i]) return null;
  }
  const before = (lines[row] ?? "").slice(0, editor.cursor.col);
  return commonPrefix(before, target[row] ?? "");
}

/**
 * Texts that, typed at the cursor of `editor` and followed by `<Esc>`,
 * could leave exactly `target`.
 */
function exactTyped(
  editor: Editor,
  target: readonly string[],
  replace: boolean,
): string[] {
  const lines = editor.lines;
  if (lines.length !== target.length) return [];
  const row = editor.cursor.line;
  for (let i = 0; i < lines.length; i++) {
    if (i !== row && lines[i] !== target[i]) return [];
  }
  const line = lines[row] ?? "";
  const goal = target[row] ?? "";
  const col = editor.cursor.col;
  const pre = line.slice(0, col);
  if (!goal.startsWith(pre)) return [];
  if (!replace) {
    const post = line.slice(col);
    if (goal.length < line.length || !goal.endsWith(post)) return [];
    return [goal.slice(col, goal.length - post.length)];
  }
  const out: string[] = [];
  for (let n = 1; n <= MAX_TYPED && col + n <= goal.length; n++) {
    const typed = goal.slice(col, col + n);
    const rest = line.slice(Math.min(line.length, col + n));
    if (pre + typed + rest === goal) out.push(typed);
  }
  return out;
}

/**
 * Texts that, typed at the cursor of `editor`, match the target around the
 * same context: for a change repeated later with `.`.
 */
function contextTyped(
  editor: Editor,
  targetText: string,
  replace: boolean,
): string[] {
  const text = flatText(editor.lines);
  let offset = 0;
  for (let i = 0; i < editor.cursor.line; i++) {
    offset += (editor.lines[i] ?? "").length + 1;
  }
  offset += editor.cursor.col;
  const before = text.slice(Math.max(0, offset - CONTEXT), offset);
  const out = new Set<string>();
  // Where the same context is in the target. At the very start of the text
  // (no context) that is the start of the target.
  const places: number[] = [];
  if (before === "") places.push(0);
  for (
    let at = before === "" ? -1 : targetText.indexOf(before);
    at !== -1 && places.length < 64;
    at = targetText.indexOf(before, at + 1)
  ) {
    places.push(at);
  }
  for (const at of places) {
    if (out.size >= 6) break;
    const start = at + before.length;
    for (let n = 1; n <= MAX_TYPED && start + n <= targetText.length; n++) {
      const typed = targetText.slice(start, start + n);
      if (typed.includes("\n")) break;
      // One character after: the next place that differs may follow it.
      const after = replace
        ? text.slice(offset + n, offset + n + 1)
        : text.slice(offset, offset + 1);
      if (after === "" || targetText.startsWith(after, start + n)) {
        out.add(typed);
      }
    }
  }
  return [...out];
}
