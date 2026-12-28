/**
 * Edit tasks. Each makes one change with the group whose turn it is: a
 * draft of keys, built from the selected commands only, is typed into the
 * engine to get the target text. The edit solver then finds the fewest keys
 * from the start to that text, which is the hint. The draft is only a way
 * to pick a target: the solver often finds a shorter way there.
 */
import { features, type Snippet } from "@/content/snippet";
import {
  COMMANDS,
  GROUPS,
  allowedCommands,
  group,
  type CategoryId,
  type GroupId,
  hintable,
} from "@/skills/catalog";
import type { EditSolver, PlanShape } from "@/solver/edit";
import {
  commonPrefix,
  commonSuffix,
  diffText,
  flatText,
  sameLines,
} from "@/solver/diff";
import { placedCursor } from "@/solver/movement";
import {
  MOTIONS,
  TEXT_OBJECTS,
  createState,
  step,
  surroundHighlights,
  type EditorState,
  type Key,
  type NormalCommand,
  type Position,
} from "@/vim";
import { MIN_KEYS } from "./movement";
import { pick, pickWeighted, type Random } from "./random";
import type { EditTask } from "./task";

/** The longest edit task. */
export const MAX_EDIT_KEYS = 12;
/**
 * The most commands one solve for a new task may run. Solvable drafts take
 * a few thousand at most; a draft past this is dropped for another, so the
 * next task never keeps the user waiting.
 */
export const MAKE_RUNS = 4_000;
/** The most characters an edit task asks to type. */
export const MAX_TYPED = 8;

export const OPERATOR_GROUPS: readonly GroupId[] = [
  "delete-operator",
  "change-operator",
  "yank-put",
  "case-operators",
  "indent",
  "surround",
];
/** Operator groups whose changes `.` can repeat: all but yanking. */
const CHANGING_GROUPS = OPERATOR_GROUPS.filter((g) => g !== "yank-put");
/** Groups with a way into Insert mode, for the insert-mode editing keys. */
const INSERTING_GROUPS: readonly GroupId[] = [
  "insert-append",
  "open-line",
  "change-operator",
];

/** Groups with an edit for `:norm` to make from the start of a line. */
const NORMAL_GROUPS: readonly GroupId[] = [
  "insert-append",
  "single-chars",
  "case-operators",
  "increment",
  "commenting",
];

function groupsIn(category: CategoryId): GroupId[] {
  return GROUPS.filter((g) => g.category === category).map((g) => g.id);
}

const MOVEMENT_GROUPS: readonly GroupId[] = groupsIn("movement");
/**
 * Movement that edits and selections take: they move without a window, so
 * not by the screen, and leave marks to round trips.
 */
const MOVING_GROUPS = MOVEMENT_GROUPS.filter(
  (g) => g !== "screen-scrolling" && g !== "marks-jumplist",
);
/** Of those, movement that leaves the line, to select lines and blocks. */
const LINE_GROUPS = MOVING_GROUPS.filter(
  (g) => g !== "find-in-line" && g !== "line-positions",
);
/**
 * Of those, movement between the places of a register task, more than the
 * few that `%` goes to.
 */
const COPY_GROUPS = LINE_GROUPS.filter((g) => g !== "matching-pair");
/**
 * Movement that gets far enough for a round trip: to another line, in more
 * than the one key `%` takes there and back.
 */
const TRIP_GROUPS = MOVEMENT_GROUPS.filter(
  (g) =>
    g !== "marks-jumplist" && g !== "find-in-line" && g !== "matching-pair",
);

/**
 * What a group needs before it can make tasks: one group of each set. Text
 * objects follow an operator or extend a selection; `.` repeats a change an
 * operator makes, somewhere a movement reaches, as at the cursor a plan
 * without `.` is as short; the insert-mode keys need Insert mode; and a
 * selection needs something to extend it; a round trip needs a way out
 * before marks bring it back; registers need a yank and a put and a way to
 * another line, and a put in Insert mode also a way into it and a word to
 * yank; a macro (or `Q` running one) needs `I` and `A` to make a change
 * of two edits and `j` to go on to the next line; and `:norm` needs an edit
 * that works from the start of any line.
 * Empty for a group that makes tasks on its own.
 */
export function partners(id: GroupId): readonly (readonly GroupId[])[] {
  if (group(id).category === "text-objects")
    return [[...OPERATOR_GROUPS, "visual-char"]];
  if (id === "visual-char")
    return [[...MOVING_GROUPS, ...groupsIn("text-objects")]];
  if (id === "visual-line" || id === "visual-block") return [LINE_GROUPS];
  if (id === "visual-extras")
    return [["visual-char", "visual-line", "visual-block"], MOVING_GROUPS];
  if (id === "dot-repeat") return [CHANGING_GROUPS, MOVING_GROUPS];
  if (id === "insert-editing") return [INSERTING_GROUPS];
  if (id === "marks-jumplist") return [TRIP_GROUPS];
  if (id === "named-registers") return [["yank-put"], COPY_GROUPS];
  if (id === "insert-put")
    return [
      ["yank-put"],
      ["insert-append", "open-line"],
      ["word-objects", "word-motions"],
      COPY_GROUPS,
    ];
  if (id === "macros") return [["insert-append"], ["basic-movement"]];
  if (id === "ex-normal") return [NORMAL_GROUPS];
  if (id === "neovim-mappings")
    return [["macros"], ["insert-append"], ["basic-movement"]];
  return [];
}

/** The sets of `partners` that none of the selected `groups` is in. */
export function unmetPartners(
  id: GroupId,
  groups: readonly GroupId[],
): readonly (readonly GroupId[])[] {
  return partners(id).filter((set) => !set.some((p) => groups.includes(p)));
}

/** The selected groups that cannot make tasks, for want of a partner. */
export function idleGroups(groups: readonly GroupId[]): GroupId[] {
  return groups.filter((g) => unmetPartners(g, groups).length > 0);
}

export function isMovement(id: GroupId): boolean {
  return group(id).category === "movement";
}

/** Keys that make a change, with how the solver should search for it. */
interface Draft {
  readonly keys: readonly Key[];
  readonly shape: PlanShape;
  readonly edits: number;
}

/** Keys that make a surround, and where `.` may make it again. */
interface SurroundDraft {
  readonly keys: Key[];
  readonly fits: (state: EditorState) => boolean;
}

/** An edit task, apart from the text it is on. */
export type EditCandidate = Omit<
  EditTask,
  "snippetId" | "language" | "lines" | "start" | "topline"
>;

/** How many tries a task gets before the focus group is given up on. */
const FOCUSED_TRIES = 6;
const TRIES = 9;
/** Drafts screened for each text-object try, which costs no solving. */
const SCREENED = 12;

/** Counts on drafts: mostly none. */
const COUNT_WEIGHTS = new Map<number, number>([
  [1, 6],
  [2, 2],
  [3, 1],
]);
/** Movement commands before an edit: mostly a few. */
const REACH_WEIGHTS = new Map<number, number>([
  [0, 3],
  [1, 4],
  [2, 2],
]);
/** Lengths of typed text: mostly short. */
const TYPED_WEIGHTS = new Map<number, number>([
  [1, 5],
  [2, 5],
  [3, 5],
  [4, 4],
  [5, 3],
  [6, 2],
  [7, 1],
  [8, 1],
]);

/** Lines that have an object of each pair group to work on. */
const OBJECT_LINES: Partial<Record<GroupId, RegExp>> = {
  "quote-objects": /(["'`])[^"'`]*\1/,
  "bracket-objects": /[([{<][^)\]}>]*[)\]}>]/,
  "tag-objects": /<([A-Za-z][\w-]*)[^<>]*>.*<\/\1>/,
  surround: /(["'`])[^"'`]+\1|(?<!\w)\([^()]+\)|\[[^[\]]+\]|\{[^{}]+\}/,
};

/** Keys that delete a surround, and what a text needs for them. */
const REMOVED: readonly { key: Key; in?: "code" | "tags" | "no-tags" }[] = [
  { key: ")" },
  { key: "]" },
  { key: "}" },
  { key: ">", in: "no-tags" },
  { key: '"' },
  { key: "'" },
  { key: "`" },
  { key: "f", in: "code" },
  { key: "t", in: "tags" },
];
/** New surrounds: mostly closing brackets, which add no blanks. */
const ADDED_IN_CODE = new Map<Key, number>([
  [")", 8],
  ["]", 4],
  ["}", 4],
  ['"', 6],
  ["'", 4],
  ["`", 3],
  ["(", 1],
  ["{", 2],
  ["f", 4],
]);
const ADDED_IN_PROSE = new Map<Key, number>([
  [")", 6],
  ["]", 3],
  ['"', 6],
  ["'", 3],
  ["*", 3],
  ["_", 3],
]);
const ADDED_IN_TAGS = new Map<Key, number>([...ADDED_IN_CODE, ["t", 20]]);
const TAG_NAMES = ["b", "p", "em", "li", "div", "span"] as const;
const FUNCTION_NAMES = ["log", "len", "max", "str", "load", "wrap"] as const;
/** Motions whose text on one line is worth surrounding. */
const SURROUND_MOTIONS = new Set<string>(
  "w e b W E B $ ^ 0 g_ f F t T %".split(" "),
);
/** The most lines between the two sides of a surround to delete or change. */
const SURROUND_LINES = 5;
/** Tries at keys for one surround, which cost no solving. */
const SURROUND_TRIES = 12;

/** Motions that need a following character. */
const CHAR_MOTIONS = new Set<string>(["f", "F", "t", "T"]);
/** Motions that depend on an earlier search. */
const REPEAT_MOTIONS = new Set<string>([";", ","]);

/**
 * What a pair on one line looks like, for keys that are also other signs and
 * for brackets that would be needed after a name.
 */
const PAIRED: Readonly<Record<Key, RegExp>> = {
  ")": /(?<![\w.>\])]|\w!)\([^()]*\)/g,
  "]": /(?<![\w.>\])]|\w!)\[[^[\]]*\]/g,
  ">": /<[\w\s,.[\]:/@]+>/g,
  '"': /"[^"]*"/g,
  "`": /`[^`]*`/g,
  // Not an apostrophe.
  "'": /(?<!\w)'[^']*'(?!\w)/g,
};

/**
 * Whether the delimiters `key` finds from the cursor look like a pair: those
 * of a string or a name in angle brackets, not two with text between them.
 */
function isPaired(state: EditorState, key: Key): boolean {
  const pattern = PAIRED[key];
  if (!pattern) return true;
  const waiting = typeKeys(state, ["c", "s", key]);
  const [left, right] = surroundHighlights(waiting).map((s) => s.anchor);
  if (!left || left.line !== right?.line) return false;
  return [...(state.lines[left.line] ?? "").matchAll(pattern)].some(
    ({ 0: whole, index }) =>
      index === left.col && index + whole.length - 1 === right.col,
  );
}

/**
 * Whether the text of `line` between two columns has words and none of them
 * cut, and both or neither of every pair of brackets and quotes.
 */
export function isWhole(line: string, from: number, to: number): boolean {
  const cuts = (col: number) => /^\w\w$/.test(line.slice(col - 1, col + 1));
  if (cuts(from) || cuts(to)) return false;
  const text = line.slice(from, to);
  return /\w/.test(text) && keepsStrings(line, from, to) && isBalanced(text);
}

/**
 * Whether the text of `line` between two columns is outside of strings at
 * both ends, or all in one. Apostrophes do not count as quotes.
 */
export function keepsStrings(line: string, from: number, to: number): boolean {
  const text = line.replace(/(?<=\w)'(?=\w)/g, " ");
  return ['"', "'", "`"].every((quote) => {
    const count = (end: number) => text.slice(0, end).split(quote).length - 1;
    const before = count(from);
    return before % 2 === 1 ? count(to) === before : count(to) % 2 === 0;
  });
}

/** Whether a `ys` waits to surround whole text, on one line. */
function asksForWhole({ lines, surround }: EditorState): boolean {
  const { first, last } = surround.prompt ?? {};
  if (!first || !last) return false;
  if (first.line !== last.line || first.col > last.col) return false;
  return isWhole(lines[first.line] ?? "", first.col, last.col + 1);
}

/** Whether brackets nest in `text`. */
export function isBalanced(text: string): boolean {
  let left = text.replace(/[^()[\]{}]/g, "");
  for (let before = ""; before !== left;) {
    before = left;
    left = left.replace(/\(\)|\[\]|\{\}/g, "");
  }
  return left === "";
}

/** Whether a text is markup, where surrounds are mostly tags. */
export function hasTags(snippet: Snippet): boolean {
  return features(snippet.lines).tags;
}

function keysOf(command: string): Key[] {
  if (command.startsWith("<") && command.length > 1) return [command];
  return Array.from(command);
}

function countKeys(count: number): Key[] {
  return count > 1 ? Array.from(String(count)) : [];
}

/** Makes edit tasks for one set of selected groups. */
export class EditMaker {
  private readonly allowed: ReadonlySet<NormalCommand>;
  private readonly motions: readonly string[];
  private readonly operators: readonly string[];
  private readonly movement: boolean;

  constructor(
    private readonly groups: readonly GroupId[],
    private readonly solver: EditSolver,
    private readonly random: Random,
  ) {
    this.allowed = allowedCommands(groups);
    this.motions = MOTIONS.filter(
      (m) =>
        this.allowed.has(m) &&
        COMMANDS[m].group !== null &&
        hintable(m) &&
        !REPEAT_MOTIONS.has(m),
    );
    this.operators = (["d", "c", "g~", "gu", "gU", ">", "<"] as const).filter(
      (op) => this.allowed.has(op),
    );
    this.movement = groups.some(isMovement);
  }

  /**
   * An edit task from `start` whose hint uses `focus`, or failing that any
   * edit the drafts for `focus` lead to; null when none was found.
   */
  make(
    snippet: Snippet,
    lines: readonly string[],
    start: Position,
    focus: GroupId,
  ): EditCandidate | null {
    const base = createState(lines, start, this.solver.options);
    const objects = group(focus).category === "text-objects";
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const found = this.target(snippet, base, focus, objects ? SCREENED : 1);
      if (!found) continue;
      const { draft, after } = found;
      const plan = this.solver.solve(
        this.solver.startState(lines, placedCursor(start.line, start.col)),
        after.lines,
        {
          maxKeys: Math.min(MAX_EDIT_KEYS, draft.keys.length),
          shape: draft.shape,
          maxEdits: draft.edits,
          prefer: focus,
          maxRuns: MAKE_RUNS,
        },
      );
      if (!plan || plan.keystrokes < MIN_KEYS) continue;
      const groups = [...new Set(plan.steps.flatMap((s) => s.groups))];
      if (!groups.includes(focus) && attempt < FOCUSED_TRIES) continue;
      return {
        kind: "edit",
        target: after.lines,
        hint: plan.steps,
        optimal: plan.keystrokes,
        groups,
        end: { line: plan.end.line, col: plan.end.col },
        shape: draft.shape,
        edits: draft.edits,
        visual: null,
      };
    }
    return null;
  }

  /**
   * A draft that changes the text, and the editor after it. With several
   * `tries`, the first whose change spans more than a word: a text object
   * there is more likely the best way to make it.
   */
  private target(
    snippet: Snippet,
    base: EditorState,
    focus: GroupId,
    tries: number,
  ): { draft: Draft; after: EditorState } | null {
    let fallback: { draft: Draft; after: EditorState } | null = null;
    for (let n = 0; n < tries; n++) {
      const draft = this.draft(snippet, base, focus);
      if (!draft || draft.keys.length < MIN_KEYS) continue;
      const after = typeKeys(base, draft.keys);
      if (after.mode !== "normal" || after.pending.length > 0) continue;
      if (sameLines(after.lines, base.lines)) continue;
      if (tries === 1 || spansWords(base.lines, after.lines)) {
        return { draft, after };
      }
      fallback ??= { draft, after };
    }
    return fallback;
  }

  private draft(
    snippet: Snippet,
    base: EditorState,
    focus: GroupId,
  ): Draft | null {
    const reach = this.reach(base, focus);
    const at = typeKeys(base, reach);
    const single = (keys: Key[] | null): Draft | null =>
      keys && { keys: [...reach, ...keys], shape: "single", edits: 1 };
    switch (focus) {
      case "delete-operator":
        return single(this.deleteKeys(at));
      case "change-operator":
        return single(this.changeKeys(snippet, at));
      case "case-operators":
        return single(this.operatorKeys(at, this.pickOf(["g~", "gu", "gU"])));
      case "commenting":
        return single(this.operatorKeys(at, this.pickOf(["gc"])));
      case "indent":
        return single(this.indentKeys(at));
      case "single-chars":
        return single(this.singleCharKeys(snippet, at));
      case "replace-mode":
        return single(["R", ...this.typed(snippet), "<Esc>"]);
      case "join":
        return single(this.joinKeys());
      case "increment":
        return single(this.incrementKeys(at));
      case "insert-append":
        return single([
          this.pickOf(["i", "a", "I", "A"]) ?? "i",
          ...this.typed(snippet),
          "<Esc>",
        ]);
      case "open-line":
        return single([
          this.pickOf(["o", "O"]) ?? "o",
          ...this.typed(snippet),
          "<Esc>",
        ]);
      case "insert-editing":
        return single(this.insertEditingKeys(snippet, at));
      case "yank-put":
        return this.putDraft(reach, at, this.takeKeys(at));
      case "dot-repeat":
        return this.repeatDraft(snippet, reach, at);
      case "surround":
        return single(this.surroundDraft(snippet, at)?.keys ?? null);
      default:
        if (group(focus).category === "text-objects") {
          return this.objectDraft(snippet, focus, reach, at);
        }
        return null;
    }
  }

  private count(): number {
    return pickWeighted(this.random, COUNT_WEIGHTS);
  }

  /** One of `commands` that is selected, or null. */
  private pickOf<T extends string>(commands: readonly T[]): T | null {
    const usable = commands.filter((c) =>
      this.allowed.has(c as unknown as NormalCommand),
    );
    return usable.length > 0 ? pick(this.random, usable) : null;
  }

  /**
   * A few movement commands to where the edit starts, or none. For a text
   * object, first down or up to a line that has one, when `j` or `k` can.
   */
  private reach(state: EditorState, focus: GroupId): Key[] {
    if (!this.movement) return [];
    const keys: Key[] = [];
    let at = state;
    const has = OBJECT_LINES[focus];
    const here = state.cursor.line;
    if (has && !has.test(state.lines[here] ?? "")) {
      const rows = state.lines
        .map((line, row) => (has.test(line) ? row : -1))
        .filter((row) => row !== -1);
      const row = rows.length > 0 ? pick(this.random, rows) : null;
      const motion = row === null ? null : row > here ? "j" : "k";
      if (row !== null && motion && this.allowed.has(motion)) {
        const vertical = [...countKeys(Math.abs(row - here)), motion];
        keys.push(...vertical);
        at = typeKeys(at, vertical);
      }
    }
    const steps = pickWeighted(this.random, REACH_WEIGHTS);
    for (let i = 0; i < steps; i++) {
      const motion = this.motionKeys(at, false);
      if (!motion) break;
      keys.push(...motion);
      at = typeKeys(at, motion);
    }
    return keys;
  }

  /**
   * A selected motion as keys, with a count now and then; `f`-style ones
   * get a character from the line. Null when no motion is selected.
   */
  private motionKeys(
    state: EditorState,
    operand: boolean,
    motions = this.motions,
  ): Key[] | null {
    if (motions.length === 0) return null;
    const motion = pick(this.random, motions);
    const count = operand ? 1 : this.count();
    if (CHAR_MOTIONS.has(motion)) {
      const line = state.lines[state.cursor.line] ?? "";
      const forward = motion === "f" || motion === "t";
      const chars = forward
        ? line.slice(state.cursor.col + 2)
        : line.slice(0, Math.max(0, state.cursor.col - 1));
      const options = Array.from(chars).filter((c) => c !== " ");
      if (options.length === 0) return null;
      return [motion, pick(this.random, options)];
    }
    return [...countKeys(count), ...keysOf(motion)];
  }

  /** What an operator works on: a motion, a text object or its line. */
  private operandKeys(state: EditorState, op: string): Key[] {
    const objects = TEXT_OBJECTS.filter((o) =>
      this.allowed.has(o as NormalCommand),
    );
    const choices: (() => Key[] | null)[] = [
      () => [...countKeys(this.count()), ...keysOf(op).slice(-1)],
    ];
    if (this.motions.length > 0) {
      choices.push(() => this.motionKeys(state, true));
      choices.push(() => this.motionKeys(state, true));
    }
    if (objects.length > 0) {
      choices.push(() => keysOf(pick(this.random, objects)));
    }
    return pick(this.random, choices)() ?? keysOf(op).slice(-1);
  }

  private operatorKeys(state: EditorState, op: string | null): Key[] | null {
    if (!op) return null;
    return [...keysOf(op), ...this.operandKeys(state, op)];
  }

  private deleteKeys(state: EditorState): Key[] | null {
    if (this.allowed.has("D") && this.random() < 0.15) return ["D"];
    return this.operatorKeys(state, "d");
  }

  private changeKeys(snippet: Snippet, state: EditorState): Key[] | null {
    const roll = this.random();
    const typed = [...this.typed(snippet), "<Esc>"];
    if (roll < 0.1) return ["C", ...typed];
    if (roll < 0.2) return [...countKeys(this.count()), "s", ...typed];
    if (roll < 0.25) return ["S", ...typed];
    const op = this.operatorKeys(state, "c");
    return op && [...op, ...typed];
  }

  private indentKeys(state: EditorState): Key[] | null {
    const op = this.pickOf([">", "<"]);
    if (!op) return null;
    const indented = /^\s/.test(state.lines[state.cursor.line] ?? "");
    // `<` on an unindented line changes nothing; prefer `>` there.
    const chosen = op === "<" && !indented && this.allowed.has(">") ? ">" : op;
    return this.operatorKeys(state, chosen);
  }

  private singleCharKeys(snippet: Snippet, state: EditorState): Key[] | null {
    const line = state.lines[state.cursor.line] ?? "";
    const command = this.pickOf(["x", "X", "r", "~"]);
    if (command === "r") {
      const chars = Array.from(new Set(snippet.lines.join("")));
      const options = chars.filter(
        (c) => c !== " " && c !== line.charAt(state.cursor.col),
      );
      return options.length > 0 ? ["r", pick(this.random, options)] : null;
    }
    return command && [...countKeys(this.count()), command];
  }

  private joinKeys(): Key[] | null {
    const command = this.pickOf(["J", "gJ"]);
    if (!command) return null;
    const count = this.random() < 0.25 ? 3 : 1;
    return [...countKeys(count), ...keysOf(command)];
  }

  private incrementKeys(state: EditorState): Key[] | null {
    const command = this.pickOf(["<C-a>", "<C-x>"]);
    if (!command) return null;
    const line = state.lines[state.cursor.line] ?? "";
    if (!/\d/.test(line.slice(state.cursor.col))) return null;
    const amount = pick(this.random, [1, 1, 1, 2, 3, 5, 10]);
    return [...countKeys(amount), command];
  }

  private insertEditingKeys(
    snippet: Snippet,
    state: EditorState,
  ): Key[] | null {
    const enter = this.pickOf(["a", "A", "i", "I", "o", "O"]);
    const start = enter ? [enter] : this.operatorKeys(state, "c");
    const erase = this.pickOf(["i_<C-w>", "i_<C-u>", "i_<C-h>"]);
    if (!start || !erase) return null;
    const eraseKey = erase.slice(2);
    const times = eraseKey === "<C-u>" ? 1 : pick(this.random, [1, 1, 2]);
    const typed = this.random() < 0.6 ? this.typed(snippet) : [];
    return [...start, ...Array<Key>(times).fill(eraseKey), ...typed, "<Esc>"];
  }

  /**
   * An operator with an object of the focused group: a change, or a yank
   * of the object put elsewhere.
   */
  private objectDraft(
    snippet: Snippet,
    focus: GroupId,
    reach: Key[],
    state: EditorState,
  ): Draft | null {
    const op = this.pickOf([...this.operators, "y", "ys"]);
    const objects = TEXT_OBJECTS.filter(
      (o) => COMMANDS[o].group === focus && this.allowed.has(o),
    );
    if (!op || objects.length === 0) return null;
    const keys = [...keysOf(op), ...keysOf(pick(this.random, objects))];
    if (op === "y") return this.putDraft(reach, state, keys);
    if (op === "ys") {
      if (!asksForWhole(typeKeys(state, keys))) return null;
      const all = [...reach, ...keys, ...this.addedKeys(snippet)];
      return { keys: all, shape: "single", edits: 1 };
    }
    const edit = op === "c" ? [...keys, ...this.typed(snippet), "<Esc>"] : keys;
    return { keys: [...reach, ...edit], shape: "single", edits: 1 };
  }

  /** A yank, or a delete, for a put to use. */
  private takeKeys(state: EditorState): Key[] | null {
    const takers: string[] = ["y"];
    if (this.allowed.has("d")) takers.push("d");
    return this.operatorKeys(state, pick(this.random, takers));
  }

  /** Keys that `take` text here, then a put after a little movement. */
  private putDraft(
    reach: Key[],
    state: EditorState,
    take: Key[] | null,
  ): Draft | null {
    const put = this.pickOf(["p", "P"]);
    if (!take || !put) return null;
    const taken = typeKeys(state, take);
    const move = this.movement ? (this.motionKeys(taken, false) ?? []) : [];
    return {
      keys: [...reach, ...take, ...move, put],
      shape: "put",
      edits: 2,
    };
  }

  /** A change from a selected operator, then `.` after some movement. */
  private repeatDraft(
    snippet: Snippet,
    reach: Key[],
    state: EditorState,
  ): Draft | null {
    const op = this.pickOf([...this.operators, "ys"]);
    if (!op) return null;
    const surround = op === "ys" ? this.surroundDraft(snippet, state) : null;
    const change = op === "ys" ? surround?.keys : this.operatorKeys(state, op);
    if (!change) return null;
    const first =
      op === "c" ? [...change, ...this.typed(snippet, 4), "<Esc>"] : change;
    const edits = pick(this.random, [2, 2, 3, 4]);
    const keys: Key[] = [...reach, ...first];
    let at = typeKeys(state, first);
    const changed = new Changed();
    if (!changed.add(state.lines, at.lines)) return null;
    for (let n = 1; n < edits; n++) {
      const move = this.motionKeys(at, false) ?? [];
      const moved = typeKeys(at, move);
      if (surround && !surround.fits(moved)) return null;
      const next = typeKeys(moved, ["."]);
      // Each repeat changes text no earlier edit touched, as the solver's
      // plans do: one landing on an earlier change has no plan to find.
      if (!changed.add(moved.lines, next.lines)) return null;
      keys.push(...move, ".");
      at = next;
    }
    return { keys, shape: "repeat", edits };
  }

  /** Adding, changing or deleting a surround where the cursor is. */
  private surroundDraft(
    snippet: Snippet,
    state: EditorState,
  ): SurroundDraft | null {
    const roll = this.random();
    const add = () => this.addDraft(snippet, state);
    const remove = (changes: boolean) => (): SurroundDraft | null => {
      const found = this.removable(snippet, state);
      if (found.length === 0) return null;
      const key = pick(this.random, found);
      const fits = (at: EditorState) =>
        this.removable(snippet, at).includes(key);
      if (!changes) return { keys: ["d", "s", key], fits };
      const added = this.addedKeys(snippet, key);
      return key === added[0]
        ? null
        : { keys: ["c", "s", key, ...added], fits };
    };
    const makers =
      roll < 0.45
        ? [add]
        : [remove(roll < 0.75), remove(true), remove(false), add];
    for (const make of makers) {
      const draft = make();
      if (draft) return draft;
    }
    return null;
  }

  /** The keys whose surround around or near the cursor can go. */
  private removable(snippet: Snippet, state: EditorState): Key[] {
    const tags = hasTags(snippet);
    return REMOVED.filter(({ key, in: where }) => {
      if (where === "code" && (snippet.kind !== "code" || tags)) return false;
      if (where === "tags" && !tags) return false;
      if (where === "no-tags" && tags) return false;
      const { lines } = typeKeys(state, ["d", "s", key]);
      if (lines.length !== state.lines.length) return false;
      const changed = lines.flatMap((line, row) =>
        line === state.lines[row] ? [] : [row],
      );
      const [first] = changed;
      const last = changed.at(-1);
      return (
        first !== undefined &&
        last !== undefined &&
        last - first <= SURROUND_LINES &&
        // A line of its own for a bracket would be left blank.
        changed.every((row) => (lines[row] ?? "").trim() !== "") &&
        isPaired(state, key)
      );
    }).map(({ key }) => key);
  }

  /** `ys` around some words, without cutting one in two. */
  private addDraft(snippet: Snippet, state: EditorState): SurroundDraft | null {
    const objects = TEXT_OBJECTS.filter(
      (o) => this.allowed.has(o) && hintable(o) && o !== "ip" && o !== "ap",
    );
    const motions = this.motions.filter((m) => SURROUND_MOTIONS.has(m));
    const operand = (): Key[] => {
      const roll = this.random();
      if (objects.length > 0 && roll < (motions.length > 0 ? 0.5 : 0.8))
        return keysOf(pick(this.random, objects));
      if (motions.length === 0 || roll > 0.88) return ["s"];
      return this.motionKeys(state, true, motions) ?? ["s"];
    };
    for (let n = 0; n < SURROUND_TRIES; n++) {
      const keys: Key[] = ["y", "s", ...operand()];
      const fits = (at: EditorState) => asksForWhole(typeKeys(at, keys));
      if (fits(state))
        return { keys: [...keys, ...this.addedKeys(snippet)], fits };
    }
    return null;
  }

  /** The keys that say what to surround with, in place of `old` if given. */
  private addedKeys(snippet: Snippet, old?: Key): Key[] {
    const tags = hasTags(snippet);
    const weights =
      snippet.kind !== "code"
        ? ADDED_IN_PROSE
        : tags
          ? ADDED_IN_TAGS
          : ADDED_IN_CODE;
    const letter = old === "t" || old === "f" ? old : null;
    const key = letter ?? pickWeighted(this.random, weights);
    if (key !== "t" && key !== "f") return [key];
    const name = pick(this.random, key === "t" ? TAG_NAMES : FUNCTION_NAMES);
    // Changing a tag or a call asks for the name at once.
    return [...(letter ? [] : [key]), ...Array.from(name), "<CR>"];
  }

  private typed(snippet: Snippet, most?: number): Key[] {
    return typedText(this.random, snippet, most);
  }
}

/**
 * Text to type: a token of the snippet, so it fits the language. Mostly a
 * word, now and then punctuation.
 */
export function typedText(
  random: Random,
  snippet: Snippet,
  most = MAX_TYPED,
): Key[] {
  const pattern = random() < 0.85 ? /[A-Za-z0-9_]+/g : /[^\sA-Za-z0-9_]+/g;
  const tokens = snippet.lines.join(" ").match(pattern);
  const length = Math.min(most, pickWeighted(random, TYPED_WEIGHTS));
  const all = tokens ?? ["x"];
  const fitting = all.filter((t) => t.length >= length);
  const token = pick(random, fitting.length > 0 ? fitting : all);
  return Array.from(token.slice(0, length));
}

/**
 * The stretches of the text that edits changed so far, as offsets into the
 * text joined by newlines.
 */
class Changed {
  private spans: { from: number; to: number }[] = [];

  /**
   * Records one edit's change, unless it changed nothing or touches a
   * stretch an earlier edit changed. Returns whether it was recorded.
   */
  add(before: readonly string[], after: readonly string[]): boolean {
    const a = flatText(before);
    const b = flatText(after);
    const pre = commonPrefix(a, b);
    const suf = commonSuffix(a, b, Math.min(a.length, b.length) - pre);
    const end = a.length - suf;
    const grown = b.length - a.length;
    if (a === b) return false;
    // A change touching an earlier one, or one character away (a line
    // break between them, say), joins it into one stretch to change.
    if (this.spans.some((s) => pre <= s.to + 1 && end + 1 >= s.from)) {
      return false;
    }
    this.spans = this.spans.map((s) =>
      s.from >= end ? { from: s.from + grown, to: s.to + grown } : s,
    );
    this.spans.push({ from: pre, to: end + grown });
    return true;
  }
}

/** Whether the text a change removes or replaces is more than one word. */
function spansWords(
  before: readonly string[],
  after: readonly string[],
): boolean {
  const removed = diffText(flatText(before), flatText(after))
    .filter((p) => p.kind === "delete")
    .map((p) => p.text)
    .join("");
  return /\w\W+\w/.test(removed);
}

/** Types keys into a state with every command allowed. */
function typeKeys(state: EditorState, keys: readonly Key[]): EditorState {
  let s = state;
  for (const key of keys) s = step(s, key).state;
  return s;
}
