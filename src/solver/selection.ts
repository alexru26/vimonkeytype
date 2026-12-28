/**
 * The selection solver: the fewest keystrokes that select a region in Visual
 * mode, and that change text through a selection.
 *
 * A selection is made by moving to where it starts, starting Visual mode, and
 * then moving the cursor, taking a text object or going to the other end with
 * `o`. A motion never moves the anchor, so only starts that are an end of the
 * region are worth moving from, and the movement solver finds the way from
 * there to the other end. Every other command runs in the real engine.
 *
 * Two kinds of solution are not looked for, as they are almost never shorter:
 * a text object after a motion, and going both ways from the middle of the
 * region (`v`, a motion, `o`, a motion) after a movement.
 */
import { MAX_LINES } from "@/content/snippet";
import {
  COMMANDS,
  hintCountLimit,
  type GroupId,
  hintable,
} from "@/skills/catalog";
import {
  TEXT_OBJECTS,
  VISUAL_MODES,
  blockColumns,
  createState,
  parseVisual,
  sameSelection,
  selectedLines,
  visualPart,
  withSelection,
  type EditorOptions,
  type Key,
  type NormalCommand,
  type Position,
  type Selection,
  type VisualMode,
} from "@/vim";
import { Editor, NEOVIM_OPTIONS, isVisualMode } from "@/vim/editor";
import { isBefore, samePos } from "@/vim/motions";
import { reachesLineEnds } from "@/vim/selection";
import { vcolSpan } from "@/vim/text";
import { TextCache } from "./cache";
import { sameLines } from "./diff";
import {
  PREFER_BONUS,
  moveStep,
  press,
  type EditPlan,
  type EditSolver,
  type PlanStep,
} from "./edit";
import {
  COMMAND_WEIGHT,
  KEY_WEIGHT,
  MovementSolver,
  bestByPosition,
  planTo,
  type CursorState,
  type Reached,
  type ReachedStates,
} from "./movement";

/** What a selection has to be, with one that is as an example. */
export interface SelectionGoal {
  readonly selection: Selection;
  /**
   * - `exact`: the same text in the same mode.
   * - `lines`: the same lines, characterwise or linewise, for a command that
   *   works on whole lines either way.
   * - `line-ends`: a block over the same lines to the end of each.
   */
  readonly accepts: "exact" | "lines" | "line-ends";
}

/** A change made through a selection. */
export interface VisualChange {
  readonly goal: SelectionGoal;
  /** The command on the selection, then the text it has typed, if any. */
  readonly commands: readonly (readonly Key[])[];
  /** The command takes text for a put to bring back elsewhere. */
  readonly put: boolean;
}

export interface SelectionStart {
  readonly cursor: CursorState;
  /** A selection to start with, whose cursor is at `cursor`. */
  readonly selection: Selection | null;
}

export interface SelectionLimits {
  readonly maxKeys: number;
  /** Among plans of the fewest keys, one using this group wins. */
  readonly prefer?: GroupId;
}

/** A cursor state with the selection it ends. */
interface Node {
  readonly mode: VisualMode;
  readonly anchor: Position;
  readonly cursor: CursorState;
  readonly steps: readonly PlanStep[];
  readonly keys: number;
  readonly cost: number;
}

/** Groups and cost of a Visual mode command. */
function describe(
  keys: readonly Key[],
  surround = false,
): { step: PlanStep; cost: number } {
  const result = parseVisual(keys, { surround });
  const part = result.status === "complete" ? visualPart(result.parsed) : null;
  const info = part === null ? null : COMMANDS[part];
  return {
    step: { keys, groups: info?.group ? [info.group] : [] },
    cost: keys.length * KEY_WEIGHT + COMMAND_WEIGHT + (info?.rank ?? 0),
  };
}

/** Whether `selection` is what `goal` asks for. */
export function meetsGoal(
  lines: readonly string[],
  selection: Selection,
  goal: SelectionGoal,
  tabstop: number,
): boolean {
  const wanted = goal.selection;
  if (goal.accepts === "exact")
    return sameSelection(lines, selection, wanted, tabstop);
  const a = selectedLines(selection);
  const b = selectedLines(wanted);
  if (a.top !== b.top || a.bottom !== b.bottom) return false;
  return goal.accepts === "lines"
    ? selection.mode !== "visual-block"
    : selection.mode === "visual-block" && selection.toLineEnd;
}

/** Lines of text whose Visual mode movement is kept: four short texts. */
const MAX_TEXT_LINES = 4 * MAX_LINES;

/** Solves selections with one set of allowed commands. */
export class SelectionSolver {
  readonly options: EditorOptions;
  private readonly modes: readonly NormalCommand[];
  private readonly objects: readonly string[];
  private readonly movers = new TextCache(
    MAX_TEXT_LINES,
    (lines) => new MovementSolver(lines, this.allowed, this.options, true),
  );

  constructor(
    private readonly edits: EditSolver,
    private readonly allowed: ReadonlySet<NormalCommand>,
    options: EditorOptions = NEOVIM_OPTIONS,
  ) {
    this.options = options;
    this.modes = VISUAL_MODES.filter((m) => allowed.has(m));
    this.objects = TEXT_OBJECTS.filter((o) => allowed.has(o) && hintable(o));
  }

  private movement(lines: readonly string[]): MovementSolver {
    return this.movers.get(lines);
  }

  /**
   * The best plan from `start` to a selection that meets `goal`, or null
   * when none fits the limits. Its end is the cursor with the selection on.
   */
  select(
    lines: readonly string[],
    start: SelectionStart,
    goal: SelectionGoal,
    limits: SelectionLimits,
  ): EditPlan | null {
    const node = this.search(lines, start, goal, limits);
    return (
      node && { keystrokes: node.keys, steps: node.steps, end: node.cursor }
    );
  }

  private search(
    lines: readonly string[],
    start: SelectionStart,
    goal: SelectionGoal,
    limits: SelectionLimits,
  ): Node | null {
    return new Search(lines, goal, limits, {
      options: this.options,
      allowed: this.allowed,
      modes: this.modes,
      objects: this.objects,
      moves: this.movement(lines),
      normal: this.edits.movement(lines),
    }).run(start);
  }

  /**
   * The best plan from `cursor` that makes `change` and leaves `target`, or
   * null when none fits the limits.
   */
  change(
    lines: readonly string[],
    cursor: CursorState,
    change: VisualChange,
    target: readonly string[],
    limits: SelectionLimits & { readonly maxRuns?: number },
  ): EditPlan | null {
    const steps = change.commands.map((keys, i): PlanStep => {
      if (i === 0) return describe(keys, this.options.surround).step;
      return { keys, groups: [] };
    });
    const typed = steps.reduce((n, s) => n + s.keys.length, 0);
    let best: EditPlan | null = null;
    for (const goal of this.sameChanges(lines, change, target)) {
      const most = Math.min(limits.maxKeys, best?.keystrokes ?? Infinity);
      const node = this.search(lines, { cursor, selection: null }, goal, {
        ...limits,
        maxKeys: most - typed - (change.put ? 1 : 0),
      });
      if (!node) continue;
      const editor = editorWith(lines, node, this.options);
      for (const step of steps) for (const key of step.keys) press(editor, key);
      const keys = node.keys + typed;
      const all = [...node.steps, ...steps];
      if (!change.put) {
        if (!sameLines(editor.lines, target)) continue;
        if (best && keys >= best.keystrokes) continue;
        best = { keystrokes: keys, steps: all, end: cursorOf(editor) };
        continue;
      }
      const rest = this.edits.solve(
        {
          lines: editor.lines,
          cursor: cursorOf(editor),
          registers: editor.registers,
          redo: null,
          surround: editor.surround,
        },
        target,
        {
          maxKeys: most - keys,
          shape: "single",
          prefer: "yank-put",
          ...(limits.maxRuns !== undefined && { maxRuns: limits.maxRuns }),
        },
      );
      if (!rest) continue;
      const total = keys + rest.keystrokes;
      if (best && total >= best.keystrokes) continue;
      best = {
        keystrokes: total,
        steps: [...all, ...rest.steps],
        end: rest.end,
      };
    }
    return best;
  }

  /**
   * The regions that make the same change. For a delete, those a little
   * before or after the change's own, such as a word with the blank after it
   * rather than before it. For a change of case, indent or numbers, those
   * that also take in text it leaves alone, such as a blank line.
   */
  private sameChanges(
    lines: readonly string[],
    change: VisualChange,
    target: readonly string[],
  ): SelectionGoal[] {
    const { goal, commands } = change;
    const command = commands[0] ?? [];
    const block = goal.selection.mode === "visual-block";
    if (change.put || commands.length !== 1 || block) return [goal];
    const name = command.filter((key) => !/^\d$/.test(key)).join("");
    const start = createState(lines, { line: 0, col: 0 }, this.options);
    const region = ordered(goal.selection);
    const same = (first: number, last: number): Selection[] => {
      const selection = resized(lines, region, first, last);
      if (!selection) return [];
      const editor = new Editor(withSelection(start, selection));
      for (const key of command) press(editor, key);
      return sameLines(editor.lines, target) ? [selection] : [];
    };
    const found: Selection[] = [];
    if (name === "d") {
      for (const by of [-1, 1]) {
        for (let n = 1; n <= MAX_SHIFT; n++) {
          const moved = same(by * n, by * n);
          if (moved.length === 0) break;
          found.push(...moved);
        }
      }
    } else if (WIDENING.has(name)) {
      for (let first = 0; first <= MAX_SHIFT; first++) {
        if (first > 0 && same(-first, 0).length === 0) break;
        for (let last = first > 0 ? 0 : 1; last <= MAX_SHIFT; last++) {
          const wider = same(-first, last);
          if (wider.length === 0) break;
          found.push(...wider);
        }
      }
    }
    return [goal, ...found.map((selection) => ({ ...goal, selection }))];
  }
}

/** How far from the planned region the same change is looked for. */
const MAX_SHIFT = 3;
/** Commands that leave alone text they have nothing to change in. */
const WIDENING = new Set(["u", "U", "~", "g~", ">", "<", "<C-a>", "<C-x>"]);

/** `selection` with its anchor before its cursor. */
function ordered(selection: Selection): Selection {
  const { anchor, cursor } = selection;
  return isBefore(cursor, anchor)
    ? { ...selection, anchor: cursor, cursor: anchor }
    : selection;
}

/**
 * An ordered selection with its first and last end moved, by lines when it
 * has whole lines and by characters on their lines otherwise. Null when that
 * leaves the text.
 */
function resized(
  lines: readonly string[],
  selection: Selection,
  first: number,
  last: number,
): Selection | null {
  const { anchor, cursor, mode } = selection;
  if (mode === "visual-line") {
    const top = anchor.line + first;
    const bottom = cursor.line + last;
    if (top < 0 || bottom >= lines.length) return null;
    return {
      ...selection,
      anchor: { line: top, col: 0 },
      cursor: { line: bottom, col: 0 },
    };
  }
  const from = anchor.col + first;
  const to = cursor.col + last;
  if (from < 0 || to >= (lines[cursor.line] ?? "").length) return null;
  return {
    ...selection,
    anchor: { line: anchor.line, col: from },
    cursor: { line: cursor.line, col: to },
  };
}

function cursorOf(editor: Editor): CursorState {
  return {
    line: editor.cursor.line,
    col: editor.cursor.col,
    curswant: editor.curswant,
    setCurswant: editor.setCurswant,
    lastFind: editor.lastFind,
  };
}

/** An editor on `lines` with the selection of `node`. */
function editorWith(
  lines: readonly string[],
  node: Node,
  options: EditorOptions,
): Editor {
  const { anchor, mode, cursor } = node;
  const base = createState(lines, { line: 0, col: 0 }, options);
  const editor = new Editor(
    withSelection(base, { mode, anchor, cursor, toLineEnd: false }),
  );
  editor.curswant = cursor.curswant;
  editor.setCurswant = cursor.setCurswant;
  editor.lastFind = cursor.lastFind;
  return editor;
}

interface Tools {
  readonly options: EditorOptions;
  readonly allowed: ReadonlySet<NormalCommand>;
  readonly modes: readonly NormalCommand[];
  readonly objects: readonly string[];
  /** Movement in Visual mode. */
  readonly moves: MovementSolver;
  /** Movement in normal mode. */
  readonly normal: MovementSolver;
}

/** One search for a selection. */
class Search {
  private best: { node: Node; cost: number } | null = null;
  private readonly top: number;
  private readonly bottom: number;
  private readonly columns: { left: number; right: number };

  constructor(
    private readonly lines: readonly string[],
    private readonly goal: SelectionGoal,
    private readonly limits: SelectionLimits,
    private readonly tools: Tools,
  ) {
    const { top, bottom } = selectedLines(goal.selection);
    this.top = top;
    this.bottom = bottom;
    this.columns = blockColumns(lines, goal.selection, tools.options.tabstop);
  }

  run(start: SelectionStart): Node | null {
    const { cursor, selection } = start;
    const none = { steps: [], keys: 0, cost: 0 };
    if (!selection) {
      this.fromNormal(cursor, none);
    } else {
      const { mode, anchor } = selection;
      const node = { mode, anchor, cursor, ...none };
      this.adjust(node, true);
      this.takeObjects(node);
      const editor = editorWith(this.lines, node, this.tools.options);
      press(editor, "<Esc>");
      const { step, cost } = describe(["<Esc>"]);
      this.fromNormal(cursorOf(editor), { steps: [step], keys: 1, cost });
    }
    return this.best?.node ?? null;
  }

  /** Selects from normal mode with the cursor at `cursor`. */
  private fromNormal(
    cursor: CursorState,
    before: Pick<Node, "steps" | "keys" | "cost">,
  ): void {
    const { normal, modes, objects } = this.tools;
    const budget = this.budget(before.keys) - 1;
    if (budget < 0) return;
    const reached = normal.explore(cursor, budget);
    const spots: { id: number; spot: Reached }[] = [];
    for (const id of bestByPosition(reached).values()) {
      const spot = reached.get(id);
      if (spot) spots.push({ id, spot });
    }
    spots.sort((a, b) => a.spot.cost - b.spot.cost);
    // Motions first: they give a bound that few text objects can beat.
    for (const withObjects of objects.length > 0 ? [false, true] : [false]) {
      for (const { id, spot } of spots) {
        const least = before.cost + spot.cost + KEY_WEIGHT;
        if (!this.canBeat(least, before.keys + spot.keystrokes + 1)) break;
        const here = spot.keystrokes === 0;
        if (!withObjects && !here && !this.isEnd(spot.state)) continue;
        const moves = planTo(reached, id).steps.map(moveStep);
        for (const command of modes) {
          const node = this.begin(spot.state, command, {
            steps: [...before.steps, ...moves],
            keys: before.keys + spot.keystrokes,
            cost: before.cost + spot.cost,
          });
          if (withObjects) {
            if (node.mode !== "visual-block") this.takeObjects(node);
          } else if (this.isGoalMode(node.mode)) {
            this.adjust(node, here);
          }
        }
      }
    }
  }

  /** Starts Visual mode with `v`, `V` or `<C-v>` at `cursor`. */
  private begin(
    cursor: CursorState,
    command: NormalCommand,
    before: Pick<Node, "steps" | "keys" | "cost">,
  ): Node {
    const { options } = this.tools;
    const at = { line: cursor.line, col: cursor.col };
    const editor = new Editor(createState(this.lines, at, options));
    editor.curswant = cursor.curswant;
    editor.setCurswant = cursor.setCurswant;
    editor.lastFind = cursor.lastFind;
    const node = { mode: "visual" as const, anchor: at, cursor, ...before };
    return this.after(node, editor, [command]);
  }

  /** The node after typing `keys` in `editor`. */
  private after(node: Node, editor: Editor, keys: readonly Key[]): Node {
    const { step, cost } = describe(keys);
    for (const key of keys) press(editor, key);
    return {
      mode: isVisualMode(editor.mode) ? editor.mode : node.mode,
      anchor: { ...(editor.visual.anchor ?? node.anchor) },
      cursor: cursorOf(editor),
      steps: [...node.steps, step],
      keys: node.keys + keys.length,
      cost: node.cost + cost,
    };
  }

  /**
   * Takes a selection to the goal by moving the cursor, or the other end
   * after `o`. With `both`, also by moving one end and then the other.
   */
  private adjust(node: Node, both: boolean): void {
    this.offer(node);
    const { allowed } = this.tools;
    const block = node.mode === "visual-block";
    const swaps = [
      ...(allowed.has("v_o") ? ["o"] : []),
      ...(allowed.has("v_O") && block ? ["O"] : []),
    ];
    const swap = (from: Node): void => {
      if (samePos(from.anchor, from.cursor)) return;
      for (const key of swaps) {
        const editor = editorWith(this.lines, from, this.tools.options);
        const swapped = this.after(from, editor, [key]);
        this.offer(swapped);
        this.moveCursor(swapped);
      }
    };
    this.moveCursor(node);
    if (swaps.length === 0) return;
    if (this.isEnd(node.cursor)) swap(node);
    if (!both) return;
    const reached = this.tools.moves.explore(
      node.cursor,
      this.budget(node.keys) - 1,
    );
    // Any column does for whole lines, so the cheapest on each is enough.
    const ends = new Map<string, number>();
    for (const [id, { state, cost }] of reached) {
      if (!this.isEnd(state)) continue;
      const { line, col } = state;
      const key = this.byLine ? `${line}` : `${line}:${col}`;
      const known = ends.get(key);
      const least = known === undefined ? null : reached.get(known);
      if (!least || cost < least.cost) ends.set(key, id);
    }
    for (const id of ends.values()) swap(this.moved(node, reached, id));
  }

  /** Moves the cursor of a selection whose anchor is where it has to be. */
  private moveCursor(node: Node): void {
    if (!this.isGoalMode(node.mode) || !this.isEnd(node.anchor)) return;
    const other = node.anchor.line === this.top ? this.bottom : this.top;
    const reached = this.tools.moves.explore(
      node.cursor,
      this.budget(node.keys),
    );
    for (const [id, { state, cost, keystrokes }] of reached) {
      if (state.line !== other) continue;
      if (!this.canBeat(node.cost + cost, node.keys + keystrokes)) continue;
      if (this.meets({ ...node, cursor: state }))
        this.offer(this.moved(node, reached, id));
    }
  }

  private moved(node: Node, reached: ReachedStates, id: number): Node {
    const plan = planTo(reached, id);
    return {
      ...node,
      cursor: plan.end,
      steps: [...node.steps, ...plan.steps.map(moveStep)],
      keys: node.keys + plan.keystrokes,
      cost: node.cost + (reached.get(id)?.cost ?? 0),
    };
  }

  /** Extends a selection with each text object, then adjusts it. */
  private takeObjects(node: Node): void {
    const { objects, options } = this.tools;
    for (const object of objects) {
      const limit = hintCountLimit(object as NormalCommand);
      let last = node;
      for (let count = 1; count <= limit; count++) {
        const keys = [
          ...(count > 1 ? String(count) : ""),
          ...Array.from(object),
        ];
        const least = node.cost + keys.length * KEY_WEIGHT;
        if (!this.canBeat(least, node.keys + keys.length)) break;
        const editor = editorWith(this.lines, node, options);
        const next = this.after(node, editor, keys);
        if (
          next.mode === last.mode &&
          samePos(next.anchor, last.anchor) &&
          samePos(next.cursor, last.cursor)
        )
          break;
        this.adjust(next, false);
        last = next;
      }
    }
  }

  /** The keys a better plan can still use after `keys`. */
  private budget(keys: number): number {
    const most = Math.min(
      this.limits.maxKeys,
      this.best?.node.keys ?? Infinity,
    );
    return Math.max(0, most - keys);
  }

  private canBeat(cost: number, keys: number): boolean {
    if (keys > this.limits.maxKeys) return false;
    const bonus = this.limits.prefer ? PREFER_BONUS : 0;
    return this.best === null || cost - bonus < this.best.cost;
  }

  private offer(node: Node): void {
    if (!this.canBeat(node.cost, node.keys) || !this.meets(node)) return;
    const { prefer } = this.limits;
    const preferred =
      prefer !== undefined && node.steps.some((s) => s.groups.includes(prefer));
    const cost = node.cost - (preferred ? PREFER_BONUS : 0);
    if (!this.best || cost < this.best.cost) this.best = { node, cost };
  }

  private meets({ mode, anchor, cursor }: Node): boolean {
    const toLineEnd = reachesLineEnds(mode, cursor);
    return meetsGoal(
      this.lines,
      { mode, anchor, cursor, toLineEnd },
      this.goal,
      this.tools.options.tabstop,
    );
  }

  private isGoalMode(mode: VisualMode): boolean {
    return this.goal.accepts === "lines"
      ? mode !== "visual-block"
      : mode === this.goal.selection.mode;
  }

  /** Any column of the first and last line is an end of the goal. */
  private get byLine(): boolean {
    const { accepts, selection } = this.goal;
    return accepts !== "exact" || selection.mode === "visual-line";
  }

  /** Whether a selection that meets the goal can have an end at `pos`. */
  private isEnd(pos: Position): boolean {
    if (pos.line !== this.top && pos.line !== this.bottom) return false;
    if (this.byLine) return true;
    const { anchor, cursor, mode } = this.goal.selection;
    if (mode === "visual") return samePos(pos, anchor) || samePos(pos, cursor);
    const { start, end } = vcolSpan(
      this.lines[pos.line] ?? "",
      pos.col,
      this.tools.options.tabstop,
    );
    return start === this.columns.left || end === this.columns.right;
  }
}
