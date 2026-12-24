/**
 * Register tasks, whose hints use a register other than the unnamed one:
 *
 * - keep: yank a word or line, delete another, and put the first in its
 *   place, keeping it across the delete with `"0p` or `"_d`;
 * - gather: collect lines from around the text with `"ayy` and `"Ayy`, and
 *   put them all in one place;
 * - scatter: yank two things into `"a` and `"b`, and put each somewhere
 *   else;
 * - insert put: type text around a yanked word with `<C-r>"` in Insert mode.
 *
 * The edit solver cannot search such plans, so the hint is built from a
 * recipe: moves (the movement solver's best) and commands. A task is only
 * made when nothing without the register is as short: no plan the solver
 * finds directly, nor two plans one after the other in the orders that
 * would do the same without it (delete first and then yank and put, put
 * one thing and then the other, and so on), nor putting over a selection.
 */
import type { Snippet } from "@/content/corpus";
import type { GroupId } from "@/skills/catalog";
import {
  moveStep,
  type EditSolver,
  type PlanShape,
  type PlanStep,
} from "@/solver/edit";
import { sameLines } from "@/solver/diff";
import { bestByPosition, placedCursor, solveMove } from "@/solver/movement";
import {
  createState,
  step,
  type EditorState,
  type Key,
  type NormalCommand,
  type Position,
} from "@/vim";
import type { EditCandidate } from "./edit";
import { MAKE_RUNS, typedText } from "./edit";
import { MAX_KEYS } from "./movement";
import { pick, shuffle, type Random } from "./random";

/** The longest register task. */
export const MAX_REGISTER_KEYS = 22;
const TRIES = 10;
/** Cells tried as the start of a recipe. */
const ANCHORS = 24;

/** One part of a recipe: a move to a cell, if any, then a command. */
interface Part {
  readonly to?: Position;
  readonly keys: readonly Key[];
  readonly groups: readonly GroupId[];
}

/** A recipe typed into the engine. */
interface Made {
  /** The moves and commands after the move to the first part. */
  readonly steps: readonly PlanStep[];
  /** The move to the first part. */
  readonly reach: readonly PlanStep[];
  /** Where the first part starts. */
  readonly anchor: Position;
  readonly state: EditorState;
}

/** A plan without the register that a task must not be beaten by. */
interface Rival {
  /** The text after the first plan, or null for one plan to the target. */
  readonly mid: readonly string[] | null;
  readonly first: PlanShape;
  readonly second: PlanShape;
}

const DIRECT: readonly Rival[] = [
  { mid: null, first: "single", second: "single" },
  { mid: null, first: "put", second: "put" },
];

function typeKeys(state: EditorState, keys: readonly Key[]): EditorState {
  return keys.reduce((s, key) => step(s, key).state, state);
}

function keyCount(steps: readonly PlanStep[]): number {
  return steps.reduce((n, s) => n + s.keys.length, 0);
}

const WORD = /[A-Za-z0-9_]/;

/** Whether keys yank, which leaves the text as it was. */
function isYank(keys: readonly Key[]): boolean {
  const command = keys[0] === '"' ? keys.slice(2) : keys;
  return command[0] === "y";
}

/** Whether a word of at least `min` characters starts at `pos`. */
function wordStart(lines: readonly string[], pos: Position, min: number) {
  const line = lines[pos.line] ?? "";
  if (!WORD.test(line.charAt(pos.col))) return false;
  if (pos.col > 0 && WORD.test(line.charAt(pos.col - 1))) return false;
  let end = pos.col;
  while (WORD.test(line.charAt(end))) end++;
  return end - pos.col >= min;
}

/** Whether the word at `pos` ends its line. */
function endsLine(lines: readonly string[], pos: Position): boolean {
  const line = lines[pos.line] ?? "";
  let end = pos.col;
  while (WORD.test(line.charAt(end))) end++;
  return end === line.length;
}

/** Every cell of a text, in order. */
function cells(lines: readonly string[]): Position[] {
  const out: Position[] = [];
  lines.forEach((text, line) => {
    for (let col = 0; col < Math.max(text.length, 1); col++)
      out.push({ line, col });
  });
  return out;
}

/** Makes register tasks for one set of selected commands. */
export class RegisterMaker {
  constructor(
    private readonly allowed: ReadonlySet<NormalCommand>,
    private readonly solver: EditSolver,
    /** The same commands without the register ones, for the rivals. */
    private readonly rivals: EditSolver,
    private readonly random: Random,
  ) {}

  private has(...commands: NormalCommand[]): boolean {
    return commands.every((c) => this.allowed.has(c));
  }

  /** A named register task from `start`, or null when none was found. */
  registers(lines: readonly string[], start: Position): EditCandidate | null {
    if (!this.has('"', "y")) return null;
    const kinds = [
      () => this.keep(lines, start),
      () => this.gather(lines, start),
      () => this.scatter(lines, start),
    ];
    for (let n = 0; n < TRIES; n++) {
      const task = pick(this.random, kinds)();
      if (task) return task;
    }
    return null;
  }

  /** An insert-mode put task from `start`, or null when none was found. */
  insertPut(
    snippet: Snippet,
    lines: readonly string[],
    start: Position,
  ): EditCandidate | null {
    const inserts = (["A", "I", "o", "O"] as const).filter((c) => this.has(c));
    const operand = this.wordOperand();
    if (!this.has("y", "i_<C-r>") || inserts.length === 0 || !operand)
      return null;
    for (let n = 0; n < TRIES; n++) {
      const [from, to] = this.pair(lines, start, (p) => wordStart(lines, p, 3));
      if (!from || !to) continue;
      const insert = pick(this.random, inserts);
      const pre = typedText(this.random, snippet, 3);
      const post = typedText(this.random, snippet, 3);
      const take: Part = {
        to: from,
        keys: ["y", ...operand],
        groups: ["yank-put"],
      };
      const enter: { to: Position; groups: readonly GroupId[] } = {
        to,
        groups: [this.insertGroup(insert), "insert-put"],
      };
      const recipe: Part[] = [
        take,
        {
          ...enter,
          keys: [insert, ...pre, "<C-r>", '"', ...post, "<Esc>"],
        },
      ];
      const rivals: Rival[] = [
        // Put the word, then type around it.
        {
          mid: this.text(lines, start, [
            take,
            { ...enter, keys: [insert, "<C-r>", '"', "<Esc>"] },
          ]),
          first: "put",
          second: "single",
        },
        // Type around where it goes, then put it there.
        {
          mid: this.text(lines, start, [
            take,
            { ...enter, keys: [insert, ...pre, ...post, "<Esc>"] },
          ]),
          first: "single",
          second: "put",
        },
      ];
      const task = this.finish(lines, start, recipe, rivals, 1);
      if (task) return task;
    }
    return null;
  }

  private insertGroup(command: string): GroupId {
    return command === "o" || command === "O" ? "open-line" : "insert-append";
  }

  /** What a word yank or delete takes: `iw`, or `e` from its start. */
  private wordOperand(): Key[] | null {
    if (this.has("iw")) return ["i", "w"];
    if (this.has("e")) return ["e"];
    return null;
  }

  /**
   * Yank a word or line, delete another, and put the first in its place,
   * with `"0P` or with the delete into `"_`.
   */
  private keep(
    lines: readonly string[],
    start: Position,
  ): EditCandidate | null {
    if (!this.has("d", "P", "p")) return null;
    const operand = this.random() < 0.5 ? this.wordOperand() : null;
    const linewise = operand === null;
    const fits = (p: Position) =>
      linewise
        ? p.col === 0 && (lines[p.line] ?? "").trim() !== ""
        : wordStart(lines, p, 2);
    const [from, to] = this.pair(lines, start, fits);
    if (!from || !to) return null;
    const object = operand ?? null;
    const yank: Part = {
      to: from,
      keys: object ? ["y", ...object] : ["y", "y"],
      groups: ["yank-put"],
    };
    const blackHole = this.random() < 0.5;
    const deleteKeys = object ? ["d", ...object] : ["d", "d"];
    const remove: Part = blackHole
      ? {
          to,
          keys: ['"', "_", ...deleteKeys],
          groups: ["named-registers", "delete-operator"],
        }
      : { to, keys: deleteKeys, groups: ["delete-operator"] };
    const putKey = (
      linewise ? to.line === lines.length - 1 : endsLine(lines, to)
    )
      ? "p"
      : "P";
    const put: Part = blackHole
      ? { keys: [putKey], groups: ["yank-put"] }
      : { keys: ['"', "0", putKey], groups: ["named-registers", "yank-put"] };
    const plainDelete: Part = {
      to,
      keys: deleteKeys,
      groups: ["delete-operator"],
    };
    const rivals: Rival[] = [
      // Delete first, then yank and put.
      {
        mid: this.text(lines, start, [plainDelete]),
        first: "single",
        second: "put",
      },
      // Yank and put next to it, then delete.
      {
        mid: this.text(lines, start, [yank, { to, keys: ["P"], groups: [] }]),
        first: "put",
        second: "single",
      },
    ];
    const select = linewise ? "V" : "v";
    const over: Part[] | null = this.has(select)
      ? [yank, { to, keys: [select, ...(object ?? []), "p"], groups: [] }]
      : null;
    return this.finish(lines, start, [yank, remove, put], rivals, 2, over);
  }

  /** Collect lines with `"ayy` and `"Ayy`, then put them in one place. */
  private gather(
    lines: readonly string[],
    start: Position,
  ): EditCandidate | null {
    if (!this.has("p")) return null;
    const count = this.random() < 0.3 ? 3 : 2;
    const usable = cells(lines).filter(
      (p) => p.col === 0 && (lines[p.line] ?? "").trim() !== "",
    );
    const picked = shuffle(this.random, usable).slice(0, count);
    if (picked.length < count) return null;
    picked.sort((a, b) => a.line - b.line);
    // Apart, or one yank of several lines would do.
    for (let i = 1; i < picked.length; i++) {
      if ((picked[i]?.line ?? 0) - (picked[i - 1]?.line ?? 0) < 2) return null;
    }
    const first = picked[0]?.line ?? 0;
    const last = picked[picked.length - 1]?.line ?? 0;
    const far = usable.filter((p) => p.line < first - 2 || p.line > last + 2);
    if (far.length === 0) return null;
    const dest = pick(this.random, far);
    const yanks: Part[] = picked.map((p, i) => ({
      to: p,
      keys: ['"', i === 0 ? "a" : "A", "y", "y"],
      groups: ["named-registers", "yank-put"],
    }));
    const recipe: Part[] = [
      ...yanks,
      {
        to: dest,
        keys: ['"', "a", "p"],
        groups: ["named-registers", "yank-put"],
      },
    ];
    // One line at a time: yank it and put it below the ones put so far.
    const rivals: Rival[] = picked.slice(0, -1).map((_, i) => ({
      mid: this.gathered(lines, start, picked.slice(0, i + 1), dest),
      first: "put",
      second: "put",
    }));
    return this.finish(lines, start, recipe, rivals, count + 1);
  }

  /** The text with `picked` lines put below `dest` in order, or null. */
  private gathered(
    lines: readonly string[],
    start: Position,
    picked: readonly Position[],
    dest: Position,
  ): readonly string[] | null {
    const recipe: Part[] = [
      ...picked.map((p, i) => ({
        to: p,
        keys: ['"', i === 0 ? "a" : "A", "y", "y"],
        groups: [],
      })),
      { to: dest, keys: ['"', "a", "p"], groups: [] },
    ];
    return this.text(lines, start, recipe);
  }

  /** Yank two things into `"a` and `"b`, then put each somewhere else. */
  private scatter(
    lines: readonly string[],
    start: Position,
  ): EditCandidate | null {
    if (!this.has("p")) return null;
    const operand = this.random() < 0.5 ? this.wordOperand() : null;
    const fits = (p: Position) =>
      operand
        ? wordStart(lines, p, 2)
        : p.col === 0 && (lines[p.line] ?? "").trim() !== "";
    const [a, b] = this.pair(lines, start, fits);
    // Words go at the end of a line, lines below one.
    const lineEnd = (p: Position) => {
      const text = lines[p.line] ?? "";
      return text !== "" && p.col === text.length - 1;
    };
    const [p1, p2] = this.pair(lines, start, (p) =>
      operand ? lineEnd(p) : p.col === 0,
    );
    if (!a || !b || !p1 || !p2) return null;
    if (Math.min(Math.abs(p1.line - a.line), Math.abs(p1.line - b.line)) < 3)
      return null;
    const take = operand ?? ["y"];
    const named = (reg: string, to: Position): Part => ({
      to,
      keys: ['"', reg, "y", ...take],
      groups: ["named-registers", "yank-put"],
    });
    const putter = (reg: string, to: Position): Part => ({
      to,
      keys: ['"', reg, "p"],
      groups: ["named-registers", "yank-put"],
    });
    const first = named("a", a);
    const recipe: Part[] = [first, named("b", b), putter("a", p1)];
    const afterFirst = this.text(lines, start, recipe);
    if (!afterFirst) return null;
    // Where the second put goes, after the first moved the text.
    const shift = operand ? 0 : p2.line > p1.line ? 1 : 0;
    const second = putter("b", { line: p2.line + shift, col: p2.col });
    const rivals: Rival[] = [
      // Yank and put one, then the other.
      {
        mid: this.text(lines, start, [
          { to: a, keys: ["y", ...take], groups: [] },
          { to: p1, keys: ["p"], groups: [] },
        ]),
        first: "put",
        second: "put",
      },
    ];
    return this.finish(lines, start, [...recipe, second], rivals, 4);
  }

  /**
   * Two different cells that `fits`, on different lines, near enough to
   * `start` to reach, or nulls.
   */
  private pair(
    lines: readonly string[],
    start: Position,
    fits: (p: Position) => boolean,
  ): [Position | null, Position | null] {
    const movement = this.solver.movement(lines);
    const reached = movement.explore(
      placedCursor(start.line, start.col),
      MAX_KEYS,
    );
    const near: Position[] = [];
    for (const id of bestByPosition(reached).values()) {
      const node = reached.get(id);
      if (!node) continue;
      const p = { line: node.state.line, col: node.state.col };
      if (fits(p)) near.push(p);
    }
    const all = cells(lines).filter(fits);
    const from = near.length > 0 ? pick(this.random, near) : null;
    if (!from) return [null, null];
    const others = shuffle(this.random, all)
      .filter((p) => p.line !== from.line)
      .slice(0, ANCHORS);
    return [from, others[0] ?? null];
  }

  /** The text a recipe leaves, typed from `start`, or null. */
  private text(
    lines: readonly string[],
    start: Position,
    recipe: readonly Part[],
  ): readonly string[] | null {
    return this.run(lines, start, recipe)?.state.lines ?? null;
  }

  /** Types a recipe from `start`, moving the best way to each part. */
  private run(
    lines: readonly string[],
    start: Position,
    recipe: readonly Part[],
  ): Made | null {
    let state = createState(lines, start, this.solver.options);
    const steps: PlanStep[] = [];
    let reach: PlanStep[] = [];
    let anchor: Position | null = null;
    for (const part of recipe) {
      if (part.to) {
        const { line, col } = state.cursor;
        const plan = solveMove(
          this.solver.movement(state.lines),
          placedCursor(line, col),
          part.to,
          MAX_KEYS,
        );
        if (!plan) return null;
        const moves = plan.steps.map(moveStep);
        state = typeKeys(
          state,
          moves.flatMap((s) => s.keys),
        );
        if (
          state.cursor.line !== part.to.line ||
          state.cursor.col !== part.to.col
        )
          return null;
        if (anchor === null) reach = moves;
        else steps.push(...moves);
      }
      anchor ??= { line: state.cursor.line, col: state.cursor.col };
      if (part.keys.length === 0) continue;
      const before = state;
      state = typeKeys(state, part.keys);
      if (state.mode !== "normal" || state.pending.length > 0) return null;
      // A command that did nothing, such as a put with nothing to put.
      if (sameLines(before.lines, state.lines) && !isYank(part.keys))
        return null;
      steps.push({ keys: part.keys, groups: part.groups });
    }
    if (!anchor) return null;
    return { steps, reach, anchor, state };
  }

  /**
   * The task a recipe makes, or null when it fails, is too long, or a
   * rival without the register is as short, or the recipe `over` that puts
   * over a selection, which the edit solver does not look for.
   */
  private finish(
    lines: readonly string[],
    start: Position,
    recipe: readonly Part[],
    rivals: readonly Rival[],
    edits: number,
    over: readonly Part[] | null = null,
  ): EditCandidate | null {
    const made = this.run(lines, start, recipe);
    if (!made) return null;
    const { steps, reach, anchor, state } = made;
    if (sameLines(state.lines, lines)) return null;
    const hint = [...reach, ...steps];
    const keys = keyCount(hint);
    if (keys > MAX_REGISTER_KEYS) return null;
    const other = over && this.run(lines, start, over);
    if (
      other &&
      sameLines(other.state.lines, state.lines) &&
      keyCount([...other.reach, ...other.steps]) <= keys
    )
      return null;
    if (this.beaten(lines, start, state.lines, keys, rivals)) return null;
    return {
      kind: "edit",
      target: state.lines,
      hint,
      optimal: keys,
      groups: [...new Set(hint.flatMap((s) => s.groups))],
      end: { line: state.cursor.line, col: state.cursor.col },
      shape: "fixed",
      fixed: { anchor, steps },
      edits,
      visual: null,
    };
  }

  /** Whether a plan without the register is at most `keys` long. */
  private beaten(
    lines: readonly string[],
    start: Position,
    target: readonly string[],
    keys: number,
    rivals: readonly Rival[],
  ): boolean {
    const solver = this.rivals;
    const begin = solver.startState(lines, placedCursor(start.line, start.col));
    const limits = (maxKeys: number, shape: PlanShape) => ({
      maxKeys,
      shape,
      maxRuns: MAKE_RUNS,
    });
    for (const rival of [...DIRECT, ...rivals]) {
      if (!rival.mid) {
        if (solver.solve(begin, target, limits(keys, rival.first))) return true;
        continue;
      }
      if (sameLines(rival.mid, lines) || sameLines(rival.mid, target)) continue;
      const first = solver.solve(
        begin,
        rival.mid,
        limits(keys - 1, rival.first),
      );
      if (!first) continue;
      const then = solver.startState(rival.mid, first.end);
      const rest = keys - first.keystrokes;
      if (rest > 0 && solver.solve(then, target, limits(rest, rival.second)))
        return true;
    }
    return false;
  }
}
