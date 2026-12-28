/**
 * Ex solutions: the shortest ex command, with any move before it, that makes
 * a change.
 *
 * A change has a few ways to make it: `:s` with one pattern or another, `:m`
 * up or down, `:g` on lines that match. They do not depend on the cursor, so
 * they are worked out once, when a task is made. What does depend on it is
 * the range, and whether to go to the lines first, which `solve` works out
 * for wherever the cursor is.
 *
 * Ranges are typed as the line numbers show them: relative to the cursor, or
 * from the first or last line (`+3`, `$`, `%`), and as a count, in front
 * (`3:`) or at the end (`:+3d4`).
 *
 * The patterns tried are parts of the text itself, with `^`, `$` and `.`, and
 * `.*` up to either end of the line. Others can be shorter now and then.
 */
import type { GroupId } from "@/skills/catalog";
import { COMMANDS } from "@/skills/catalog";
import {
  type EX_PARTS,
  createState,
  runEx,
  step,
  type EditorOptions,
  type EditorState,
  type Key,
  type NormalCommand,
} from "@/vim";
import { commonPrefix, commonSuffix, sameLines } from "./diff";
import { moveStep, type EditSolver, type PlanStep } from "./edit";
import { planTo, type CursorState } from "./movement";

export type ExName = (typeof EX_PARTS)[number];

/** The most keys a hint spends to get to the lines before a command. */
const MAX_REACH = 4;
/** The most characters of context around a change in a pattern. */
const MAX_CONTEXT = 4;
/** The longest part of a line that `:g` looks for. */
const MAX_LINE_PATTERN = 8;
/** Commands kept for each way to make a change. */
const KEPT = 6;
/** The most keys a shorter range can save, so how much longer one can be. */
const RANGE_KEYS = 5;

/** The lines a command has to be given, and those it may be. */
interface LineRange {
  readonly first: number;
  readonly last: number;
  /** Lines from here to `first`, and from `last` to `high`, do no harm. */
  readonly low: number;
  readonly high: number;
}

/** One way to make a change, from any cursor. */
export interface ExWay {
  /** The command that makes it, which the statusline names. */
  readonly name: ExName;
  /** The groups of all the commands in it. */
  readonly groups: readonly GroupId[];
  /** What is typed after the range. */
  readonly body: string;
  /** The lines it works on, or null when it finds them itself (`:g`). */
  readonly range: LineRange | null;
  /** For `:m` and `:t`, how many lines are above where the lines go. */
  readonly to?: number;
  /** Lines after `range` to make the same `:s` on, with `&`. */
  readonly again?: readonly number[];
}

export interface ExPlan {
  readonly way: ExWay;
  readonly steps: readonly PlanStep[];
  readonly keystrokes: number;
  readonly end: EditorState;
}

/** The keys that type `text` on the command line. */
export function lineKeys(text: string): Key[] {
  return Array.from(text).flatMap((ch): Key[] => {
    const code = ch.charCodeAt(0);
    if (code === 0x1b) return ["<C-v>", "<Esc>"];
    if (code < 0x20)
      return ["<C-v>", `<C-${String.fromCharCode(code + 0x60)}>`];
    return [ch];
  });
}

/** The shortest of `texts`, the first of them when several are. */
function shortest(texts: readonly string[]): string {
  return texts.reduce((a, b) => (b.length < a.length ? b : a));
}

/** The shortest address of `line` with the cursor on line `at` of `count`. */
export function address(line: number, at: number, count: number): string {
  const by = line - at;
  if (by === 0) return ".";
  const sign = by > 0 ? "+" : "-";
  const far = Math.abs(by);
  const texts = [far === 1 ? sign : `${sign}${far}`];
  if (line === count - 1) texts.push("$");
  if (line === 0) texts.push("1");
  if (line === count - 2) texts.push("$-");
  return shortest(texts);
}

/** What is typed up to the command: any count, `:` and the range. */
export function rangeText(
  first: number,
  last: number,
  at: number,
  count: number,
): string {
  if (first === last)
    return first === at ? ":" : `:${address(first, at, count)}`;
  const from = first === at ? "" : address(first, at, count);
  const to = last === at ? "" : address(last, at, count);
  const texts = [`:${from},${to}`];
  // `3:` types `:.,.+2`.
  if (first === at) texts.unshift(`${last - first + 1}:`);
  if (first === 0 && last === count - 1) texts.unshift(":%");
  return shortest(texts);
}

/** Bounds worth trying for one end of a range, from `low` to `high`. */
function bounds(low: number, high: number, near: number, at: number): number[] {
  const inside = [at - 1, at, at + 1].map((line) =>
    Math.min(Math.max(line, low), high),
  );
  return [...new Set([near, low, high, ...inside])];
}

/**
 * `body` with a count, which makes it work on `n` lines from its address; null
 * for a command that takes none.
 */
function counted(name: ExName, body: string, n: number): string | null {
  if (name === ":d" || name === ":>" || name === ":<") return `${body}${n}`;
  if (name !== ":s") return null;
  const delim = body.charAt(1);
  const parts = splitDelimited(body.slice(2), delim);
  // The count goes after the flags, which come after two parts.
  return `${body}${delim.repeat(Math.max(3 - parts, 0))}${n}`;
}

/** How many parts unescaped `delim` splits `text` into. */
function splitDelimited(text: string, delim: string): number {
  let parts = 1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === delim) parts++;
  }
  return parts;
}

/** What is typed for a way with a range from line `at`, up to `<CR>`. */
function rangedText(
  { name, body }: ExWay,
  range: LineRange,
  at: number,
  count: number,
): string {
  const { first, last, low } = range;
  const text = shortestRange(range, at, count) + body;
  if (first === last && low === first) return text;
  const texts = [text];
  for (const from of bounds(low, first, first, at)) {
    const ending = from < last && counted(name, body, last - from + 1);
    if (ending) texts.push(rangeText(from, from, at, count) + ending);
  }
  return shortest(texts);
}

/** The shortest text up to the command of `range` from line `at`. */
function shortestRange(range: LineRange, at: number, count: number): string {
  const { first, last, low, high } = range;
  let best: string | null = null;
  for (const from of bounds(low, first, first, at))
    for (const to of bounds(last, high, last, at)) {
      const text = rangeText(from, to, at, count);
      if (best === null || text.length < best.length) best = text;
    }
  return best ?? ":";
}

/** Where `:m` and `:t` put the lines, as an address after `to` lines. */
function destination(to: number, at: number, count: number): string {
  return to === 0 ? "0" : address(to - 1, at, count);
}

/** Escapes `text` to be found as it is, in a pattern ended by `delim`. */
function escapePattern(text: string, delim: string): string {
  return text.replace(/[\\^$.*[~/#,]/g, (ch) =>
    "/#,".includes(ch) && ch !== delim ? ch : `\\${ch}`,
  );
}

/** Characters that a pattern has to escape, which `.` also finds. */
const SPECIAL = /[\\^$.*[~]/g;

function escapeReplacement(text: string, delim: string): string {
  return text.replace(/[\\&~/#,]/g, (ch) =>
    "/#,".includes(ch) && ch !== delim ? ch : `\\${ch}`,
  );
}

/** What one line changes into, and where. */
interface Segment {
  readonly line: number;
  readonly col: number;
  readonly from: string;
  readonly to: string;
}

/** The part of a line that `before` and `after` differ in. */
function segment(line: number, before: string, after: string): Segment {
  const pre = commonPrefix(before, after);
  const most = Math.min(before.length, after.length) - pre;
  const suf = commonSuffix(before, after, most);
  return {
    line,
    col: pre,
    from: before.slice(pre, before.length - suf),
    to: after.slice(pre, after.length - suf),
  };
}

/**
 * `at`, and the same change further to the left: a character added or taken
 * out next to an equal one can be either of them.
 */
function sameSegments(text: string, at: Segment): Segment[] {
  const found = [at];
  if (at.from !== "" && at.to !== "") return found;
  let { col, from, to } = at;
  const turned = (part: string) => part.slice(-1) + part.slice(0, -1);
  while (col > 0 && text.charAt(col - 1) === (from || to).slice(-1)) {
    col--;
    from = turned(from);
    to = turned(to);
    found.push({ ...at, col, from, to });
  }
  return found;
}

/** A command for some lines, and what it makes of every line of the text. */
interface Applied {
  readonly name: ExName;
  readonly groups: readonly GroupId[];
  readonly body: string;
  readonly result: readonly string[];
}

/** Finds the ways to make a change, and the shortest from a cursor. */
export class ExPlanner {
  constructor(
    private readonly allowed: ReadonlySet<NormalCommand>,
    private readonly edits: EditSolver,
  ) {}

  private get options(): EditorOptions | undefined {
    return this.edits.options;
  }

  private has(...commands: NormalCommand[]): boolean {
    return commands.every((c) => this.allowed.has(c));
  }

  private groups(...names: NormalCommand[]): GroupId[] {
    const groups = names.map((n) => COMMANDS[n].group);
    return [...new Set(groups.filter((g) => g !== null))];
  }

  /** The text once `body` ran on every line, or null when it failed. */
  private applied(
    lines: readonly string[],
    body: string,
  ): readonly string[] | null {
    const state = createState(lines, { line: 0, col: 0 }, this.options);
    const after = runEx(state, body);
    return after.message?.startsWith("E") ? null : after.lines;
  }

  /**
   * Every way found to change `before` into `after`. `word` is a word that was
   * replaced by another, when it was, which can be several times on a line.
   */
  ways(
    before: readonly string[],
    after: readonly string[],
    word?: { readonly from: string; readonly to: string },
  ): ExWay[] {
    if (before.length !== after.length)
      return [
        ...this.lineWays(before, after),
        ...this.deleteWays(before, after),
      ];
    const changed = before.flatMap((text, line) =>
      text === after[line] ? [] : [line],
    );
    const first = changed[0];
    if (first === undefined) return [];
    const at = segment(first, before[first] ?? "", after[first] ?? "");
    const applied = [
      ...this.substitutes(before, after, changed, at, word),
      ...this.normals(before, after, changed, at),
      ...this.shifts(before, after, changed),
    ];
    return [
      ...this.lineWays(before, after),
      ...this.ranged(before, after, changed, applied),
      ...this.matched(before, changed, applied),
    ];
  }

  /** The commands given a range, for those that no line in it spoils. */
  private ranged(
    before: readonly string[],
    after: readonly string[],
    changed: readonly number[],
    applied: readonly Applied[],
  ): ExWay[] {
    const first = changed[0] ?? 0;
    const last = changed.at(-1) ?? 0;
    const found: ExWay[] = [];
    /** The shortest bodies so far, by how far their range can stretch. */
    const seen = new Set<string>();
    for (const { name, groups, body, result } of applied) {
      const fits = (line: number) => result[line] === after[line];
      let fitting = true;
      for (let line = first; line <= last; line++) fitting &&= fits(line);
      if (!fitting) continue;
      let low = first;
      while (low > 0 && fits(low - 1)) low--;
      let high = last;
      while (high < before.length - 1 && fits(high + 1)) high++;
      const key = `${name} ${low} ${high}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ name, groups, body, range: { first, last, low, high } });
    }
    return found;
  }

  /** The commands run by `:g` or `:v` on lines that match. */
  private matched(
    before: readonly string[],
    changed: readonly number[],
    applied: readonly Applied[],
  ): ExWay[] {
    const found: ExWay[] = [];
    const must = new Set(changed);
    let best = Infinity;
    for (const { body, groups, result } of applied) {
      if (body.length >= best) continue;
      const may = new Set(
        before.flatMap((text, line) => (result[line] === text ? [line] : [])),
      );
      for (const line of must) may.delete(line);
      for (const way of this.matching(before, must, may, body, groups)) {
        best = Math.min(best, body.length + 4);
        found.push(way);
      }
    }
    return found;
  }

  /**
   * `:g` and `:v` running `body` on all the lines in `must`, and on others
   * only when they are in `may`.
   */
  matching(
    lines: readonly string[],
    must: ReadonlySet<number>,
    may: ReadonlySet<number>,
    body: string,
    groups: readonly GroupId[],
  ): ExWay[] {
    const all = lines.map((_, line) => line);
    const never = new Set(all.filter((l) => !must.has(l) && !may.has(l)));
    const found: ExWay[] = [];
    const add = (
      name: ":g" | ":v",
      yes: ReadonlySet<number>,
      no: ReadonlySet<number>,
    ) => {
      if (!this.has(name)) return;
      const pattern = linePattern(lines, yes, no);
      if (pattern === null) return;
      found.push({
        name,
        groups: [...new Set([...this.groups(name), ...groups])],
        body: `${name.slice(1)}${pattern}${body}`,
        range: null,
      });
    };
    add(":g", must, never);
    add(":v", never, must);
    return found;
  }

  /** The `:s` commands that make the change on the lines changed. */
  private substitutes(
    before: readonly string[],
    after: readonly string[],
    changed: readonly number[],
    at: Segment,
    word?: { readonly from: string; readonly to: string },
  ): Applied[] {
    if (!this.has(":s")) return [];
    const text = before[at.line] ?? "";
    const bodies = new Set<string>();
    if (word) {
      // One of the times it is there, less what both words share.
      const inner = segment(at.line, word.from, word.to);
      const next = text.indexOf(word.from, Math.max(at.col - inner.col, 0));
      if (next !== -1)
        for (const body of substituteBodies(text, {
          ...inner,
          col: next + inner.col,
        }))
          bodies.add(body);
    }
    for (const same of sameSegments(text, at))
      for (const body of substituteBodies(text, same)) bodies.add(body);
    return this.working(":s", [...bodies], before, after, changed);
  }

  /** The `:norm` commands that make the change on the lines changed. */
  private normals(
    before: readonly string[],
    after: readonly string[],
    changed: readonly number[],
    at: Segment,
  ): Applied[] {
    if (!this.has(":norm")) return [];
    const bodies = normalEdits(before[at.line] ?? "", at)
      .filter(({ needs }) => this.has(...needs))
      .map(({ keys, needs }) => ({ body: normalBody(keys), needs }));
    const needs = new Map(bodies.map((b) => [b.body, b.needs]));
    return this.working(":norm", [...needs.keys()], before, after, changed).map(
      (a) => ({
        ...a,
        groups: this.groups(":norm", ...(needs.get(a.body) ?? [])),
      }),
    );
  }

  /** `:>` and `:<`, once or more. */
  private shifts(
    before: readonly string[],
    after: readonly string[],
    changed: readonly number[],
  ): Applied[] {
    return ([":>", ":<"] as const).flatMap((name) => {
      if (!this.has(name)) return [];
      const bodies = [1, 2, 3].map((n) => name.slice(1).repeat(n));
      return this.working(name, bodies, before, after, changed);
    });
  }

  /** The first few of `bodies`, shortest first, that do what they should. */
  private working(
    name: ExName,
    bodies: readonly string[],
    before: readonly string[],
    after: readonly string[],
    changed: readonly number[],
  ): Applied[] {
    const found: Applied[] = [];
    const reaches = new Set<string>();
    const order = [...bodies].sort(
      (a, b) => lineKeys(a).length - lineKeys(b).length,
    );
    for (const body of order) {
      const least = found[0] && lineKeys(found[0].body).length;
      if (found.length >= KEPT) break;
      if (least !== undefined && lineKeys(body).length > least + RANGE_KEYS)
        break;
      const result = this.applied(before, `%${body}`);
      if (result?.length !== before.length) continue;
      if (!changed.every((line) => result[line] === after[line])) continue;
      // A longer one is only of use where it leaves more lines alone.
      const reach = result
        .map((text, line) => (text === after[line] ? "1" : "0"))
        .join("");
      if (reaches.has(reach)) continue;
      reaches.add(reach);
      found.push({ name, groups: this.groups(name), body, result });
      if (!reach.includes("0")) break;
    }
    return found;
  }

  /** `:d`, `:m` and `:t` with any range that does the same. */
  private lineWays(
    before: readonly string[],
    after: readonly string[],
  ): ExWay[] {
    const count = before.length;
    const grown = after.length - count;
    let top = 0;
    while (top < count && before[top] === after[top]) top++;
    const found: ExWay[] = [];
    const add = (name: ExName, first: number, last: number, to?: number) => {
      const range = { first, last, low: first, high: last };
      const body = name.slice(1);
      found.push({
        name,
        groups: this.groups(name),
        body,
        range,
        ...(to !== undefined && { to }),
      });
    };
    if (grown < 0 && this.has(":d")) {
      const size = -grown;
      // Next to equal lines, the same goes for a range further up.
      for (let first = Math.max(top - size, 0); first <= top; first++)
        if (sameLines(without(before, first, size), after))
          add(":d", first, first + size - 1);
    } else if (grown > 0 && this.has(":t")) {
      for (let to = Math.max(top - grown, 0); to <= top; to++) {
        const added = after.slice(to, to + grown);
        if (!sameLines(without(after, to, grown), before)) continue;
        for (let first = 0; first + grown <= count; first++)
          if (sameLines(before.slice(first, first + grown), added))
            add(":t", first, first + grown - 1, to);
      }
    } else if (grown === 0 && this.has(":m")) {
      let bottom = count - 1;
      while (bottom > top && before[bottom] === after[bottom]) bottom--;
      // The lines between them turn: some go down, or the rest go up.
      for (let first = Math.max(top - 1, 0); first <= top; first++)
        for (let last = bottom; last <= Math.min(bottom + 1, count - 1); last++)
          for (let split = first + 1; split <= last; split++) {
            const turned = [
              ...before.slice(0, first),
              ...before.slice(split, last + 1),
              ...before.slice(first, split),
              ...before.slice(last + 1),
            ];
            if (!sameLines(turned, after)) continue;
            add(":m", first, split - 1, last + 1);
            add(":m", split, last, first);
          }
    }
    return found;
  }

  /** `:g` and `:v` deleting lines. */
  private deleteWays(
    before: readonly string[],
    after: readonly string[],
  ): ExWay[] {
    const gone = new Set<number>();
    let kept = 0;
    before.forEach((text, line) => {
      if (text === after[kept]) kept++;
      else gone.add(line);
    });
    if (kept < after.length || gone.size === 0) return [];
    // `:g` can delete lines without the skill for `:d`.
    return this.matching(before, gone, new Set(), "d", []);
  }

  /** The shortest of `ways` from `cursor`, checked by typing it. */
  solve(
    lines: readonly string[],
    cursor: CursorState,
    ways: readonly ExWay[],
    target: readonly string[],
    maxKeys: number,
  ): ExPlan | null {
    const reach = this.toLines(lines, cursor, Math.min(MAX_REACH, maxKeys));
    const options: { way: ExWay; steps: PlanStep[]; keys: number }[] = [];
    for (const way of ways)
      for (const [at, moves] of reach) {
        // `:g` does the same from any line.
        if (way.range === null && at !== cursor.line) continue;
        const steps = [
          ...moves,
          { keys: this.commandKeys(way, at, lines.length), groups: way.groups },
        ];
        options.push({ way, steps, keys: keyCount(steps) });
      }
    // One command rather than two when they are as long.
    options.sort((a, b) => a.keys - b.keys || a.steps.length - b.steps.length);
    const start = createState(
      lines,
      { line: cursor.line, col: cursor.col },
      this.options,
    );
    let best: ExPlan | null = null;
    for (const { way, steps, keys } of options) {
      if (keys > maxKeys || (best && keys >= best.keystrokes)) break;
      const plan = this.finish(way, steps, start);
      if (!plan || !sameLines(plan.end.lines, target)) continue;
      if (plan.keystrokes > maxKeys) continue;
      if (!best || plan.keystrokes < best.keystrokes) best = plan;
      if (!way.again) break;
    }
    return best;
  }

  /** Types a way's first command, then goes on to the lines after it. */
  private finish(
    way: ExWay,
    first: readonly PlanStep[],
    start: EditorState,
  ): ExPlan | null {
    const type = (from: EditorState, typed: readonly PlanStep[]) =>
      typed.flatMap((s) => s.keys).reduce((s, key) => step(s, key).state, from);
    const steps = [...first];
    let end = type(start, first);
    for (const line of way.again ?? []) {
      const { line: at, col } = end.cursor;
      const placed = {
        line: at,
        col,
        curswant: 0,
        setCurswant: true,
        lastFind: null,
      };
      const moves = this.toLines(end.lines, placed, MAX_REACH).get(line);
      const again: PlanStep[] = [
        {
          keys: [
            ...lineKeys(`${rangeText(line, line, at, end.lines.length)}s`),
            "<CR>",
          ],
          groups: way.groups,
        },
      ];
      const repeat: PlanStep[] = [
        ...(moves ?? []),
        { keys: ["&"], groups: this.groups("&") },
      ];
      const use = moves && keyCount(repeat) <= keyCount(again) ? repeat : again;
      steps.push(...use);
      end = type(end, use);
    }
    if (end.mode !== "normal" || end.pending.length > 0) return null;
    return { way, steps, keystrokes: keyCount(steps), end };
  }

  private commandKeys(way: ExWay, at: number, count: number): Key[] {
    const { body, range, to } = way;
    const text =
      range === null ? `:${body}` : rangedText(way, range, at, count);
    const place = to === undefined ? "" : destination(to, at, count);
    return [...lineKeys(text + place), "<CR>"];
  }

  /** The cheapest moves to any cell on each line, no moves for its own. */
  private toLines(
    lines: readonly string[],
    cursor: CursorState,
    maxKeys: number,
  ): Map<number, PlanStep[]> {
    const reached = this.edits.movement(lines).explore(cursor, maxKeys);
    const best = new Map<number, { id: number; cost: number }>();
    for (const { line, id } of reached.bestAtCells()) {
      const cost = reached.get(id)?.cost ?? Infinity;
      if (cost < (best.get(line)?.cost ?? Infinity))
        best.set(line, { id, cost });
    }
    const moves = new Map<number, PlanStep[]>([[cursor.line, []]]);
    for (const [line, { id }] of best)
      if (line !== cursor.line)
        moves.set(line, planTo(reached, id).steps.map(moveStep));
    return moves;
  }
}

function keyCount(steps: readonly PlanStep[]): number {
  return steps.reduce((n, s) => n + s.keys.length, 0);
}

function without(
  lines: readonly string[],
  first: number,
  count: number,
): string[] {
  return [...lines.slice(0, first), ...lines.slice(first + count)];
}

/** `:norm` with keys: it needs a space only before a letter. */
export function normalBody(keys: string): string {
  return /^[a-zA-Z]/.test(keys) ? `norm ${keys}` : `norm${keys}`;
}

/**
 * The shortest pattern, with its delimiters, that finds something on every
 * line in `yes` and nothing on those in `no`; null when none does.
 */
export function linePattern(
  lines: readonly string[],
  yes: ReadonlySet<number>,
  no: ReadonlySet<number>,
): string | null {
  const [one] = yes;
  if (one === undefined) return null;
  const text = lines[one] ?? "";
  const on = (set: ReadonlySet<number>) => [...set].map((l) => lines[l] ?? "");
  const [wanted, unwanted] = [on(yes), on(no)];
  const works = (test: (line: string) => boolean) =>
    wanted.every(test) && !unwanted.some(test);
  let best: string | null = null;
  const offer = (pattern: string) => {
    if (best === null || pattern.length < best.length) best = pattern;
  };
  if (works((line) => line === "")) offer("/^$/");
  if (works((line) => line !== "")) offer("/./");
  const delims = (part: string, make: (escaped: string) => string) => {
    for (const delim of part.includes("/") ? ["/", "#", ","] : ["/"])
      offer(`${delim}${make(escapePattern(part, delim))}${delim}`);
  };
  for (let size = 1; size <= MAX_LINE_PATTERN; size++) {
    // Nothing longer is shorter once the delimiters are on.
    if (best !== null && size + 2 >= (best as string).length) break;
    for (let from = 0; from + size <= text.length; from++) {
      const part = text.slice(from, from + size);
      if (works((line) => line.includes(part))) delims(part, (p) => p);
    }
    const head = text.slice(0, size);
    if (works((line) => line.startsWith(head))) delims(head, (p) => `^${p}`);
    const tail = text.slice(-size);
    if (works((line) => line.endsWith(tail))) delims(tail, (p) => `${p}$`);
  }
  return best;
}

/** `:s` commands that may make the change `at`, on a line and others like it. */
function substituteBodies(text: string, at: Segment): string[] {
  const { col, from, to } = at;
  const end = col + from.length;
  const bodies: string[] = [];
  const add = (pattern: string, replacement: string, delim: string) => {
    if (pattern === "") return;
    const short = `s${delim}${pattern}`;
    bodies.push(
      replacement === "" ? short : `${short}${delim}${replacement}`,
      `${short}${delim}${replacement}${delim}g`,
    );
  };
  for (let left = 0; left <= MAX_CONTEXT && left <= col; left++)
    for (let right = 0; right <= MAX_CONTEXT; right++) {
      if (left + right > MAX_CONTEXT || end + right > text.length) break;
      const found = text.slice(col - left, end + right);
      const made =
        text.slice(col - left, col) + to + text.slice(end, end + right);
      const delims = /\//.test(found + made) ? ["/", "#", ","] : ["/"];
      for (const delim of delims) {
        const literal = escapePattern(found, delim);
        const patterns = new Set([literal]);
        patterns.add(
          found.replace(SPECIAL, ".").replaceAll(delim, `\\${delim}`),
        );
        if (found.length <= 2) patterns.add(".".repeat(found.length));
        const replacements = new Set([escapeReplacement(made, delim)]);
        // `&` is the text found.
        const inside = found === "" ? -1 : made.indexOf(found);
        if (inside !== -1)
          replacements.add(
            `${escapeReplacement(made.slice(0, inside), delim)}&${escapeReplacement(
              made.slice(inside + found.length),
              delim,
            )}`,
          );
        for (const pattern of patterns)
          for (const replacement of replacements) {
            add(pattern, replacement, delim);
            if (col - left === 0) add(`^${pattern}`, replacement, delim);
            if (end + right === text.length)
              add(`${pattern}$`, replacement, delim);
          }
        const head = text.slice(col - left, col + 1);
        const tail = text.slice(Math.max(end - 1, 0), end + right);
        if (from.length > 1 && end === text.length && right === 0)
          add(
            `${escapePattern(head, delim)}.*`,
            escapeReplacement(text.slice(col - left, col) + to, delim),
            delim,
          );
        if (from.length > 1 && col === 0 && left === 0)
          add(
            `.*${escapePattern(tail, delim)}`,
            escapeReplacement(to + text.slice(end, end + right), delim),
            delim,
          );
      }
    }
  return bodies;
}

/** Keys for `:norm`, and the commands they use. */
interface NormalEdit {
  readonly keys: string;
  readonly needs: readonly NormalCommand[];
}

/** Keys that may make the change `at` from the start of its line. */
function normalEdits(text: string, at: Segment): NormalEdit[] {
  const { col, from, to } = at;
  const end = col + from.length;
  const indent = text.length - text.trimStart().length;
  /** Ways to the first character changed. */
  const reach: NormalEdit[] = [];
  const go = (keys: string, ...needs: NormalCommand[]) =>
    reach.push({ keys, needs });
  if (col === 0) go("");
  if (col > 0 && col === indent) go("^", "^");
  if (col > 0 && col === text.length - 1) go("$", "$");
  const starts = [...text.matchAll(/\w+|[^\w\s]+/g)].map((m) => m.index);
  const words = starts.filter((start) => start > 0).indexOf(col) + 1;
  if (words > 0 && words <= 3) go("w".repeat(words), "w");
  const ch = text.charAt(col);
  if (ch !== "" && col > 0) {
    if (text.indexOf(ch, 1) === col) go(`f${ch}`, "f");
    const next = text.charAt(col + 1);
    if (next !== "" && text.indexOf(next, 1) === col + 1) go(`t${next}`, "t");
  }
  const found: NormalEdit[] = [];
  const edit = (keys: string, ...needs: NormalCommand[]) => {
    for (const r of reach)
      found.push({ keys: r.keys + keys, needs: [...r.needs, ...needs] });
  };
  const whole = (keys: string, ...needs: NormalCommand[]) =>
    found.push({ keys, needs });

  const size = from.length;
  if (from === "" && to !== "") {
    if (col === text.length) whole(`A${to}`, "A");
    if (col === indent) whole(`I${to}`, "I");
    edit(`i${to}`, "i");
  }
  if (to === "") {
    edit(size === 1 ? "x" : `${size}x`, "x");
    if (end === text.length) edit("D", "D");
    edit("dw", "d", "w");
    edit("dW", "d", "W");
    // Which of two equal characters went cannot be told.
    if (size === 1 && col === text.length - 1) whole("$x", "$", "x");
  } else if (size > 0) {
    if (size === 1 && to.length === 1) edit(`r${to}`, "r");
    edit(size === 1 ? `s${to}` : `${size}s${to}`, "s");
    if (end === text.length) edit(`C${to}`, "C");
    // The words can share letters at either end.
    const word = /^\w*/.exec(text.slice(end))?.[0] ?? "";
    edit(`cw${to}${word}`, "c", "w");
  }
  if (from.toLowerCase() === to.toLowerCase() && size > 0) {
    edit(size === 1 ? "~" : `${size}~`, "~");
    const cases = [
      { keys: "gU", line: "gUU", op: "gU" },
      { keys: "gu", line: "guu", op: "gu" },
      { keys: "g~", line: "g~~", op: "g~" },
    ] as const;
    for (const { keys, line, op } of cases) {
      whole(line, op);
      for (const start of ["", "^"] as const)
        whole(`${start}${keys}w`, ...(start ? [start] : []), op, "w");
      edit(`${keys}w`, op, "w");
    }
  }
  if (/\d/.test(from) && /\d/.test(to)) {
    // The change can be to part of a number.
    const old = Number(/\d+/.exec(text)?.[0]);
    const made = text.slice(0, col) + to + text.slice(end);
    const by = Number(/\d+/.exec(made)?.[0]) - old;
    const times = Math.abs(by) === 1 ? "" : String(Math.abs(by));
    if (by > 0) whole(`${times}\x01`, "<C-a>");
    if (by < 0) whole(`${times}\x18`, "<C-x>");
  }
  whole("gcc", "gc");
  return found;
}
