/**
 * Plans for copying: words and lines yanked in some places and put in
 * others, with named registers or without.
 *
 * The edit solver cannot search plans of this many commands, so this one
 * knows more about the text. A few sites change, and each may only hold
 * one of the few texts that make sense on the way to its goal. Every
 * command is run in the engine, and the moves between them are the
 * movement solver's best.
 *
 * `follow` types a given outline the shortest way. `matched` then looks for
 * any plan as short without some group's commands: a best first search over
 * every order of yanks, puts, deletes, typing and puts over a selection.
 * Where it cannot settle the matter it says there is one: it stops after a
 * number of steps, and a cell further than it looks counts as one key
 * further than that, which may be too near but never too far.
 */
import { COMMANDS, hintCountLimit, type GroupId } from "@/skills/catalog";
import {
  createState,
  step,
  type EditorState,
  type Key,
  type NormalCommand,
  type Position,
} from "@/vim";
import { moveStep, type EditSolver, type PlanStep } from "./edit";
import { flatText } from "./diff";
import {
  COMMAND_WEIGHT,
  KEY_WEIGHT,
  bestByPosition,
  movementCommands,
  placedCursor,
  planTo,
  type CursorState,
  type Reached,
  type ReachedStates,
} from "./movement";

/** A stretch of the text that changes. */
export interface Site {
  /** Where it starts, as an offset into the lines joined by newlines. */
  readonly at: number;
  /** What it holds at first. */
  readonly from: string;
  /** What it should hold. */
  readonly goal: string;
  /** What it may hold on the way. */
  readonly between: readonly string[];
  /** The takes its goal is made of. */
  readonly pieces: readonly string[];
  /** How many characters of its goal are in none of them. */
  readonly typed: number;
}

export interface CopyJob {
  readonly lines: readonly string[];
  readonly start: Position;
  /** In the order they come in the text, with other text between them. */
  readonly sites: readonly Site[];
  /** Texts worth yanking. A line ends with its newline. */
  readonly takes: readonly string[];
}

/** One step of an outline: a text to yank, or what to make a site hold. */
export type Stage =
  | { readonly take: string; readonly name: string | null }
  | { readonly site: number; readonly holds: string };

export interface CopyPlan {
  readonly keystrokes: number;
  /** The way to the first command. */
  readonly reach: readonly PlanStep[];
  readonly anchor: Position;
  /** The first command and everything after it. */
  readonly steps: readonly PlanStep[];
  readonly end: EditorState;
}

/** How far to look for cells, in keys: less with many ways to move. */
const FAR_HOP = 5;
const NEAR_HOP = 4;
const MANY_MOTIONS = 16;
/** States looked at before giving up. */
const MAX_STATES = 400;
/** New searches for moves before giving up: each is slow with many motions. */
const MAX_LOOKS = 40;
const FEW_LOOKS = 24;
/** States kept after each stage of an outline. */
const KEPT = 4;
const NAMES = ["a", "b"] as const;
const WORDS = /[A-Za-z0-9_]+|[^\sA-Za-z0-9_]+/g;
const BLANKED = /\S+/g;

/** Keys that cover a stretch of text, typed after an operator or `v`. */
interface Cover {
  /** Where they can be typed, as offsets. */
  readonly cells: readonly number[];
  readonly keys: readonly Key[];
  readonly uses: readonly NormalCommand[];
}

type Command = Cover;

interface Node {
  readonly state: EditorState;
  readonly cursor: CursorState;
  readonly text: string;
  readonly holds: readonly string[];
  readonly keystrokes: number;
  readonly cost: number;
  /** The region the cursor is in. */
  readonly place: number;
  readonly parent: Node | null;
  /** From the parent: the move, then the command. */
  readonly moves: readonly PlanStep[];
  readonly command: PlanStep | null;
  /** Where the command was typed. */
  readonly typedAt: Position;
}

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

function digits(n: number): Key[] {
  return n > 1 ? Array.from(String(n)) : [];
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(to - from, 0) }, (_, i) => from + i);
}

/** The text of a register, a line with its newline, or null. */
function textIn(state: EditorState, name: string | null): string | null {
  const { values, previous } = state.registers;
  const register = values[(name ?? previous) as keyof typeof values];
  if (!register) return null;
  const text = register.lines.join("\n");
  return register.type === "line" ? `${text}\n` : text;
}

/** A text as offsets see it. */
class Flat {
  private readonly starts: number[] = [0];

  constructor(readonly text: string) {
    for (let i = 0; i < text.length; i++)
      if (text.charAt(i) === "\n") this.starts.push(i + 1);
  }

  position(offset: number): Position {
    let line = 0;
    while ((this.starts[line + 1] ?? Infinity) <= offset) line++;
    return { line, col: offset - (this.starts[line] ?? 0) };
  }

  offset({ line, col }: Position): number {
    return (this.starts[line] ?? 0) + col;
  }

  /** The cells of the line an offset is on. */
  line(offset: number): number[] {
    const { line } = this.position(offset);
    const from = this.starts[line] ?? 0;
    const to = (this.starts[line + 1] ?? this.text.length + 1) - 1;
    return range(from, Math.max(to, from + 1));
  }

  atStart(offset: number): boolean {
    return offset === 0 || this.text.charAt(offset - 1) === "\n";
  }

  /** At the end of a line, or of the text. */
  atEnd(offset: number): boolean {
    return offset === this.text.length || this.text.charAt(offset) === "\n";
  }

  /** Whole lines, of which `to` starts the next. */
  whole(from: number, to: number): boolean {
    return to > from && this.atStart(from) && this.text.charAt(to - 1) === "\n";
  }
}

/** The text with each site holding its part of `holds`. */
function compose(
  text: string,
  sites: readonly Site[],
  holds: readonly string[],
): string {
  let out = "";
  let from = 0;
  sites.forEach((site, i) => {
    out += text.slice(from, site.at) + (holds[i] ?? "");
    from = site.at + site.from.length;
  });
  return out + text.slice(from);
}

/** The plan that led to a node. */
function done(node: Node): CopyPlan {
  const nodes: Node[] = [];
  for (let n: Node | null = node; n?.parent; n = n.parent) nodes.unshift(n);
  return {
    keystrokes: node.keystrokes,
    reach: nodes[0]?.moves ?? [],
    anchor: nodes[0]?.typedAt ?? node.typedAt,
    steps: nodes.flatMap((n, i) => [
      ...(i === 0 ? [] : n.moves),
      ...(n.command ? [n.command] : []),
    ]),
    end: node.state,
  };
}

/** Items by priority, least first. */
class Queue<T> {
  private readonly items: { readonly item: T; readonly order: number }[] = [];

  push(item: T, order: number): void {
    const { items } = this;
    let i = items.length;
    items.push({ item, order });
    while (i > 0) {
      const up = (i - 1) >> 1;
      const parent = items[up];
      if (!parent || parent.order <= order) break;
      items[i] = parent;
      i = up;
    }
    items[i] = { item, order };
  }

  pop(): T | null {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (!top || !last) return null;
    if (items.length === 0) return top.item;
    let i = 0;
    for (;;) {
      const [l, r] = [items[2 * i + 1], items[2 * i + 2]];
      if (!l) break;
      const right = r !== undefined && r.order < l.order;
      const child = right ? r : l;
      if (child.order >= last.order) break;
      items[i] = child;
      i = 2 * i + (right ? 2 : 1);
    }
    items[i] = last;
    return top.item;
  }
}

/** A stretch of the text a plan goes to. */
interface Region {
  readonly at: number;
  readonly length: number;
}

/**
 * A bound on the keys a plan without named registers still needs: the trips
 * between where texts are and where they go, and the least each yank, put,
 * delete and insert takes. Trips count as on the text before or after all
 * the changes, whichever is shorter, from either end of a place: commands
 * leave the cursor there.
 */
class Bound {
  /** The start, the sites, then wherever the text has something to take. */
  private readonly regions: readonly Region[];
  private readonly sources: readonly (readonly number[])[];
  private readonly hops: number[][] = [];
  private readonly known = new Map<string, number>();
  private readonly takes: readonly string[];
  private readonly yankKeys: number;
  private readonly types: boolean;
  private readonly repeats: boolean;

  constructor(
    private readonly search: Search,
    private readonly reached: (
      lines: readonly string[],
      from: CursorState,
    ) => ReadonlyMap<string, Reached>,
  ) {
    const { job, original, allowed } = search;
    const { sites } = job;
    const regions: Region[] = [
      { at: offsetOf(job.lines, job.start), length: 1 },
      ...sites.map((s) => ({ at: s.at, length: s.from.length })),
    ];
    this.takes = job.takes.map((t) => t.trim());
    this.sources = job.takes.map((take) => {
      const found: number[] = [];
      for (
        let at = original.indexOf(take);
        at >= 0;
        at = original.indexOf(take, at + 1)
      ) {
        found.push(regions.length);
        regions.push({ at, length: take.length });
      }
      return found;
    });
    this.regions = regions;
    this.yankKeys = allowed.has("Y") ? 1 : 2;
    this.types = (
      ["i", "a", "I", "A", "o", "O", "c", "s", "S", "C"] as const
    ).some((c) => allowed.has(c));
    this.repeats =
      allowed.has(".") && new Set(sites.map((s) => s.goal)).size < sites.length;
  }

  /** The region a command left the cursor in: where it was typed. */
  placeOf(node: Node, before: Flat): number {
    const typed = before.offset(node.typedAt);
    const { sites } = this.search.job;
    let shift = 0;
    for (const [i, site] of sites.entries()) {
      const holds = node.parent?.holds[i] ?? site.from;
      if (node.text !== node.parent?.text) {
        if (holds !== node.holds[i]) return i + 1;
      } else if (
        typed >= site.at + shift &&
        typed <= site.at + shift + holds.length &&
        holds !== site.from
      )
        return i + 1;
      shift += holds.length - site.from.length;
    }
    // A yank: the nearest place something can be taken from.
    let found = 0;
    let least = Infinity;
    let moved = 0;
    const shifts = sites.map((site, i) => {
      moved += (node.holds[i] ?? "").length - site.from.length;
      return { at: site.at, moved };
    });
    for (let r = sites.length + 1; r < this.regions.length; r++) {
      const region = this.regions[r];
      if (!region) continue;
      const by = shifts.filter((s) => s.at <= region.at).at(-1)?.moved ?? 0;
      const from = region.at + by;
      const off = Math.max(from - typed, typed - from - region.length, 0);
      if (off < least) [found, least] = [r, off];
    }
    return found;
  }

  /** Keys needed from a node on: never more than the shortest plan has. */
  left(node: Node): number {
    const held = (textIn(node.state, null) ?? "").trim();
    const holds = node.holds;
    return this.rest(node.place, holds, this.takes.indexOf(held), true);
  }

  private hop(from: number, to: number): number {
    if (from === to) return 0;
    const row = (this.hops[from] ??= this.row(from));
    return row[to] ?? 0;
  }

  /** The least keys from either end of a region to near each other one. */
  private row(from: number): number[] {
    const { job, original, goal } = this.search;
    const least = this.regions.map(() => Infinity);
    const sites = job.sites;
    for (const text of [original, goal]) {
      const flat = new Flat(text);
      const lines = text.split("\n");
      const place = (r: number) => {
        const region = this.regions[r] ?? { at: 0, length: 1 };
        if (text === original) return region;
        let at = region.at;
        sites.forEach((s, i) => {
          if (s.at < region.at || (s.at === region.at && r !== i + 1))
            at += s.goal.length - s.from.length;
        });
        const site = r > 0 ? sites[r - 1] : undefined;
        return { at, length: site ? site.goal.length : region.length };
      };
      const begin = place(from);
      const ends = new Set([
        begin.at,
        Math.max(begin.at, begin.at + begin.length - 1),
      ]);
      for (const end of ends) {
        const p = flat.position(Math.min(end, Math.max(text.length - 1, 0)));
        const col = Math.min(
          p.col,
          Math.max((lines[p.line] ?? "").length - 1, 0),
        );
        const reached = this.reached(lines, placedCursor(p.line, col));
        const far =
          1 + Math.max(...[...reached.values()].map((r) => r.keystrokes));
        this.regions.forEach((_, to) => {
          const { at, length } = place(to);
          const cells =
            flat.whole(at, at + length) || flat.atStart(at)
              ? [...flat.line(at), ...flat.line(Math.max(at - 1, 0))]
              : range(at - 1, at + length + 1);
          let keys = far;
          for (const cell of cells) {
            const c = flat.position(cell);
            const found = reached.get(`${c.line}:${c.col}`);
            if (found) keys = Math.min(keys, found.keystrokes);
          }
          least[to] = Math.min(least[to] ?? Infinity, keys);
        });
      }
    }
    return least;
  }

  private rest(
    place: number,
    holds: readonly string[],
    held: number,
    first: boolean,
  ): number {
    const { sites } = this.search.job;
    const open = sites.flatMap((s, i) => (holds[i] === s.goal ? [] : [i]));
    if (open.length === 0) return 0;
    const key = JSON.stringify([place, holds, held]);
    const known = this.known.get(key);
    if (known !== undefined) return known;
    let least = Infinity;
    const go = (keys: number, next: () => number) => {
      if (keys < least) least = Math.min(least, keys + next());
    };
    for (const i of open) {
      const site = sites[i];
      if (!site) continue;
      const now = holds[i] ?? "";
      const at = i + 1;
      const set = (text: string) => holds.map((h, n) => (n === i ? text : h));
      const missing = site.pieces.filter((p) => !now.includes(p.trim()));
      const covered = site.pieces.filter((p) => now.includes(p.trim()));
      const kept = covered.reduce((n, p) => n + p.trim().length, 0);
      const more = now.trim().length - kept;
      const typed = Math.max(site.typed - more, 0);
      const extra = site.typed === 0 && more > covered.length ? more : 0;
      const there = this.hop(place, at);
      // One goal like another's, made by repeating its last change.
      if (this.repeats && !first)
        go(there + 1, () => this.rest(at, set(site.goal), held, false));
      if (missing.length === 0 && typed === 0) {
        // What is left is to delete, which takes over the register.
        go(there + (extra > 1 ? 2 : 1), () =>
          this.rest(at, set(site.goal), this.cut(now), false),
        );
        continue;
      }
      if (this.types) {
        const chars = missing.reduce((n, p) => n + p.trim().length, typed);
        go(there + chars + 2, () => this.rest(at, set(site.goal), held, false));
      }
      if (typed > 0 && missing.length === 0) continue;
      this.takes.forEach((take, t) => {
        const gives = missing.filter((p) => take.includes(p.trim()));
        if (gives.length === 0) return;
        const exact =
          take === gives.map((p) => p.trim()).join(" ") ||
          gives[0] === undefined;
        // Put, with deletes around what was wanted, over what was there, or
        // before typing the rest.
        const put =
          1 +
          (exact ? 0 : 3) +
          (extra > 0 ? 2 : 0) +
          (typed > 0 ? typed + 2 : 0);
        const after =
          gives.length === missing.length
            ? site.goal
            : [...covered, ...gives].join("");
        const then = () =>
          this.rest(at, set(after), exact ? t : this.cut(take), false);
        if (t === held) go(there + put, then);
        // Something a cut may have left in the register.
        else if (held === ANY) go(there + put, then);
        else
          for (const source of this.from(t, holds))
            go(
              this.hop(place, source) +
                this.yankKeys +
                this.hop(source, at) +
                put,
              then,
            );
      });
    }
    this.known.set(key, least);
    return least;
  }

  /** What the register may hold after a delete from `text`. */
  private cut(text: string): number {
    return this.takes.filter((t) => text.includes(t)).length > 1 ? ANY : -1;
  }

  /** Where a take can be yanked: from the text, or a site that holds it. */
  private from(take: number, holds: readonly string[]): number[] {
    const text = this.takes[take] ?? "";
    return [
      ...(this.sources[take] ?? []),
      ...holds.flatMap((h, i) => (h.includes(text) ? [i + 1] : [])),
    ];
  }
}

/** A register that may hold any of the texts to take. */
const ANY = -2;

function offsetOf(lines: readonly string[], { line, col }: Position): number {
  return lines.slice(0, line).reduce((n, l) => n + l.length + 1, col);
}

/** A job as the search sees it. */
interface Search {
  readonly job: CopyJob;
  readonly original: string;
  readonly goal: string;
  /** Every text the sites can make, with what each site holds. */
  readonly texts: ReadonlyMap<string, readonly string[]>;
  readonly allowed: ReadonlySet<NormalCommand>;
}

/** Plans copies for one set of allowed commands. */
export class CopyPlanner {
  /** There are many ways to move, so searches for moves are slow. */
  readonly slow: boolean;
  /** The furthest cells looked at, in keys. */
  readonly hop: number;
  /** Searches for moves made so far, not counting known ones. */
  looks = 0;
  private readonly looked = new Map<string, Map<string, Reached>>();
  private readonly trees = new WeakMap<
    Reached,
    { readonly tree: ReachedStates; readonly id: number }
  >();

  constructor(
    private readonly allowed: ReadonlySet<NormalCommand>,
    private readonly solver: EditSolver,
  ) {
    this.slow =
      movementCommands(allowed).length > MANY_MOTIONS ||
      // Each can go to any character, or any text.
      (["f", "/"] as const).some((c) => allowed.has(c));
    this.hop = this.slow ? NEAR_HOP : FAR_HOP;
  }

  /** The best way to each cell within `hop` keys, by "line:col". */
  reached(
    lines: readonly string[],
    from: CursorState,
  ): ReadonlyMap<string, Reached> {
    const key = `${from.line}:${from.col}:${from.curswant}:${from.setCurswant}:${JSON.stringify(from.lastFind)}:${flatText(lines)}`;
    const known = this.looked.get(key);
    if (known) return known;
    this.looks++;
    const tree = this.solver.movement(lines).explore(from, this.hop);
    const found = new Map<string, Reached>();
    for (const [cell, id] of bestByPosition(tree)) {
      const node = tree.get(id);
      if (!node) continue;
      this.trees.set(node, { tree, id });
      found.set(cell, node);
    }
    // Tasks on one text look from the same cells; other texts go stale.
    if (this.looked.size >= 400) this.looked.clear();
    this.looked.set(key, found);
    return found;
  }

  private search(job: CopyJob, without: GroupId | null): Search {
    const { sites } = job;
    const original = flatText(job.lines);
    let mixes: string[][] = [[]];
    for (const site of sites) {
      const holds = [...new Set([site.from, site.goal, ...site.between])];
      mixes = mixes.flatMap((mix) => holds.map((h) => [...mix, h]));
    }
    return {
      job,
      original,
      goal: compose(
        original,
        sites,
        sites.map((s) => s.goal),
      ),
      texts: new Map(mixes.map((mix) => [compose(original, sites, mix), mix])),
      allowed:
        without === null
          ? this.allowed
          : new Set(
              [...this.allowed].filter((c) => COMMANDS[c].group !== without),
            ),
    };
  }

  private begin(search: Search): Node {
    const { lines, start, sites } = search.job;
    return {
      state: createState(lines, start, this.solver.options),
      cursor: placedCursor(start.line, start.col),
      text: search.original,
      holds: sites.map((s) => s.from),
      keystrokes: 0,
      cost: 0,
      place: 0,
      parent: null,
      moves: [],
      command: null,
      typedAt: start,
    };
  }

  /**
   * The shortest way to type one of the `outlines` in at most `maxKeys`, or
   * null when none can be.
   */
  follow(
    job: CopyJob,
    outlines: readonly (readonly Stage[])[],
    maxKeys: number,
  ): CopyPlan | null {
    const search = this.search(job, null);
    let best: Node | null = null;
    for (const outline of outlines) {
      let nodes = [this.begin(search)];
      for (const stage of outline) {
        const next = new Map<string, Node>();
        for (const node of nodes) {
          const flat = new Flat(node.text);
          const reached = this.reached(node.state.lines, node.cursor);
          for (const command of this.toward(node, flat, job.sites, stage)) {
            const after = this.run(search, node, flat, command, reached, false);
            if (!after || after.keystrokes > maxKeys) continue;
            if ("take" in stage) {
              if (after.text !== node.text) continue;
              // `"A` adds to what the register held.
              const name = stage.name?.toLowerCase() ?? null;
              const had = /[A-Z]/.test(stage.name ?? "")
                ? textIn(node.state, name)
                : "";
              if (textIn(after.state, name) !== `${had ?? ""}${stage.take}`)
                continue;
            } else if (after.holds[stage.site] !== stage.holds) continue;
            const key = JSON.stringify([
              after.cursor,
              after.state.registers.values,
            ]);
            const known = next.get(key);
            if (!known || after.cost < known.cost) next.set(key, after);
          }
        }
        nodes = [...next.values()]
          .sort((a, b) => a.cost - b.cost)
          .slice(0, KEPT);
      }
      for (const node of nodes)
        if (node.text === search.goal && (!best || node.cost < best.cost))
          best = node;
    }
    return best && done(best);
  }

  /**
   * Whether some plan without the commands of `without` is at most
   * `maxKeys` long, or may be.
   */
  matched(job: CopyJob, without: GroupId, maxKeys: number): boolean {
    const search = this.search(job, without);
    const bound = new Bound(search, (lines, from) => this.reached(lines, from));
    const open = new Queue<Node>();
    const best = new Map<string, number>();
    const begin = this.begin(search);
    const push = (node: Node) => {
      const keys = node.keystrokes + bound.left(node);
      if (keys <= maxKeys) open.push(node, keys * KEY_WEIGHT - node.keystrokes);
    };
    push(begin);
    const wanted = new Set(job.takes);
    const most = this.looks + (this.slow ? FEW_LOOKS : MAX_LOOKS);
    for (let states = 0; ; states++) {
      const node = open.pop();
      if (!node) return false;
      if (node.text === search.goal) return true;
      if (states > MAX_STATES || this.looks > most) return true;
      if ((best.get(this.key(search, node)) ?? Infinity) < node.keystrokes)
        continue;
      const flat = new Flat(node.text);
      const reached = this.reached(node.state.lines, node.cursor);
      for (const command of this.commands(node, flat, job)) {
        const after = this.run(search, node, flat, command, reached, true);
        if (!after) continue;
        // A yank that takes nothing new.
        if (
          after.text === node.text &&
          (!wanted.has(textIn(after.state, null) ?? "") ||
            textIn(after.state, null) === textIn(node.state, null))
        )
          continue;
        const place = bound.placeOf(after, flat);
        const next = { ...after, place };
        const key = this.key(search, next);
        if ((best.get(key) ?? Infinity) <= next.keystrokes) continue;
        best.set(key, next.keystrokes);
        push(next);
      }
    }
  }

  /** What makes two states of a search the same. */
  private key({ allowed }: Search, node: Node): string {
    const { values, previous } = node.state.registers;
    const held = allowed.has('"')
      ? [previous, ...Object.entries(values)]
      : textIn(node.state, null);
    const redo = allowed.has(".") ? node.state.redo : null;
    return JSON.stringify([node.text, node.cursor, held, redo]);
  }

  /**
   * The node after the cheapest move to a cell of `command` and its keys,
   * or null when it does not work. With `guess`, cells out of reach are
   * just out of reach. Without, the plan is typed from its first command on
   * however that is reached, so it remembers no find made on the way there.
   */
  private run(
    { allowed, texts }: Search,
    node: Node,
    flat: Flat,
    command: Command,
    reached: ReadonlyMap<string, Reached>,
    guess: boolean,
  ): Node | null {
    if (!command.uses.every((c) => allowed.has(c))) return null;
    let at: Position | null = null;
    let way: Reached | null = null;
    for (const cell of command.cells) {
      if (cell < 0) continue;
      const p = flat.position(cell);
      const found = reached.get(`${p.line}:${p.col}`) ?? null;
      if (!at || (found && (!way || found.cost < way.cost)))
        [at, way] = [p, found];
    }
    if (!at || (!way && !guess)) return null;
    const moved = way?.state ?? {
      ...placedCursor(at.line, at.col),
      lastFind: node.cursor.lastFind,
    };
    let state: EditorState = {
      ...node.state,
      cursor: { line: at.line, col: at.col },
      curswant: moved.curswant,
      setCurswant: moved.setCurswant,
      lastFind: guess || node.parent ? moved.lastFind : null,
    };
    for (const key of command.keys) state = step(state, key).state;
    if (state.mode !== "normal" || state.pending.length > 0) return null;
    const text = flatText(state.lines);
    const holds = texts.get(text);
    if (!holds) return null;
    const groups = new Set<GroupId>();
    for (const use of command.uses) {
      const id = COMMANDS[use].group;
      if (id !== null) groups.add(id);
    }
    const hop = way?.keystrokes ?? this.hop + 1;
    const keys = command.keys.length;
    const found = way && this.trees.get(way);
    return {
      state,
      cursor: {
        ...placedCursor(state.cursor.line, state.cursor.col),
        lastFind: state.lastFind,
      },
      text,
      holds,
      keystrokes: node.keystrokes + hop + keys,
      cost:
        node.cost +
        (way?.cost ?? hop * KEY_WEIGHT) +
        keys * KEY_WEIGHT +
        COMMAND_WEIGHT,
      place: node.place,
      parent: node,
      moves: found ? planTo(found.tree, found.id).steps.map(moveStep) : [],
      command: { keys: command.keys, groups: [...groups] },
      typedAt: at,
    };
  }

  /** The commands that could do one stage of an outline. */
  private *toward(
    node: Node,
    flat: Flat,
    sites: readonly Site[],
    stage: Stage,
  ): Generator<Command> {
    if ("take" in stage) {
      const { take, name } = stage;
      for (const cover of this.yanks(flat, take))
        yield name === null
          ? cover
          : {
              ...cover,
              keys: ['"', name, ...cover.keys],
              uses: ['"', ...cover.uses],
            };
      return;
    }
    let at = 0;
    let shift = 0;
    sites.slice(0, stage.site + 1).forEach((site, i) => {
      at = site.at + shift;
      shift += (node.holds[i] ?? "").length - site.from.length;
    });
    const holds = node.holds[stage.site] ?? "";
    yield* this.edits(node, flat, at, holds, stage.holds);
  }

  /** The commands that could lead on from a node, not all of which do. */
  private *commands(
    node: Node,
    flat: Flat,
    { sites, takes }: CopyJob,
  ): Generator<Command> {
    for (const take of takes) yield* this.yanks(flat, take);
    let shift = 0;
    for (const [i, site] of sites.entries()) {
      const holds = node.holds[i] ?? site.from;
      const at = site.at + shift;
      shift += holds.length - site.from.length;
      if (holds === site.goal) continue;
      for (const next of new Set([site.goal, ...site.between])) {
        if (next === holds) continue;
        yield* this.edits(node, flat, at, holds, next);
      }
    }
  }

  /** Yanks of `take` from wherever the text has it. */
  private *yanks(flat: Flat, take: string): Generator<Command> {
    const { text } = flat;
    for (
      let from = text.indexOf(take);
      from >= 0;
      from = text.indexOf(take, from + 1)
    ) {
      const to = from + take.length;
      const line = flat.whole(from, to);
      if (take.endsWith("\n") !== line) continue;
      yield* this.covers(flat, from, to, "y");
      if (line)
        yield {
          cells: flat.line(from),
          keys: [...digits(count(take, /\n/g)), "Y"],
          uses: ["Y"],
        };
      else if (flat.atEnd(to))
        yield { cells: [from], keys: ["Y"], uses: ["Y"] };
    }
  }

  /** Operator `op` over the text between two offsets, by every motion. */
  private *covers(
    flat: Flat,
    from: number,
    to: number,
    op: "y" | "d" | "c",
  ): Generator<Command> {
    if (flat.whole(from, to)) {
      const lines = count(flat.text.slice(from, to), /\n/g);
      const cells = flat.line(from);
      yield { cells, keys: [...digits(lines), op, op], uses: [op] };
      if (lines > 1) {
        const n = digits(lines - 1);
        yield { cells, keys: [op, ...n, "j"], uses: [op, "j"] };
        const last = flat.line(to - 1);
        yield { cells: last, keys: [op, ...n, "k"], uses: [op, "k"] };
      }
      return;
    }
    for (const span of this.spans(flat, from, to))
      yield { ...span, keys: [op, ...span.keys], uses: [op, ...span.uses] };
  }

  /** Motions and text objects over the text between two offsets. */
  private *spans(flat: Flat, from: number, to: number): Generator<Cover> {
    const text = flat.text.slice(from, to);
    const start = [from];
    const repeat = (n: number, command: NormalCommand, cells = start) =>
      n > 0 && n <= hintCountLimit(command)
        ? [{ cells, keys: [...digits(n), command], uses: [command] }]
        : [];
    const words = count(text, WORDS);
    const blanked = count(text, BLANKED);
    yield* repeat(words, "w");
    yield* repeat(words, "e");
    yield* repeat(words, "b", [to]);
    yield* repeat(blanked, "W");
    yield* repeat(blanked, "E");
    yield* repeat(blanked, "B", [to]);
    yield* repeat(text.length, "l");
    yield* repeat(text.length, "h", [to]);
    const inside = range(from, to);
    if (words === 1)
      for (const object of ["iw", "aw"] as const)
        yield { cells: inside, keys: Array.from(object), uses: [object] };
    if (blanked === 1)
      for (const object of ["iW", "aW"] as const)
        yield { cells: inside, keys: Array.from(object), uses: [object] };
    if (flat.atEnd(to)) yield { cells: start, keys: ["$"], uses: ["$"] };
    for (const command of ["}", ")"] as const) yield* repeat(1, command);
    const last = text.charAt(text.length - 1);
    if (last !== "\n") yield { cells: start, keys: ["f", last], uses: ["f"] };
    if (!flat.atEnd(to))
      yield { cells: start, keys: ["t", flat.text.charAt(to)], uses: ["t"] };
  }

  /** Ways to turn what a site at `at` holds into `next`. */
  private *edits(
    node: Node,
    flat: Flat,
    at: number,
    holds: string,
    next: string,
  ): Generator<Command> {
    for (const { from, to, added } of alignments(holds, next)) {
      const [a, b] = [at + from, at + to];
      if (a === b) {
        yield* this.puts(node, flat, a, added);
        yield* this.types(node, flat, a, added);
      } else if (added === "") yield* this.deletes(flat, a, b);
      else yield* this.replaces(node, flat, a, b, added);
      if (node.state.redo !== null)
        for (const cell of new Set([a, a - 1, b, b - 1]))
          yield { cells: [cell], keys: ["."], uses: ["."] };
    }
  }

  /** The registers that hold `text`, as the keys that name them. */
  private *holding(
    node: Node,
    text: (held: string) => boolean,
  ): Generator<{ keys: Key[]; uses: NormalCommand[]; name: string }> {
    const unnamed = textIn(node.state, null);
    if (unnamed !== null && text(unnamed))
      yield { keys: [], uses: [], name: '"' };
    for (const name of [...NAMES, "0"]) {
      const held = textIn(node.state, name);
      if (held !== null && text(held))
        yield { keys: ['"', name], uses: ['"'], name };
    }
  }

  private *puts(
    node: Node,
    flat: Flat,
    at: number,
    added: string,
  ): Generator<Command> {
    const line = added.endsWith("\n");
    if (line && !flat.atStart(at)) return;
    for (const { keys, uses } of this.holding(node, (t) => t === added)) {
      if (at < flat.text.length)
        yield {
          cells: line ? flat.line(at) : [at],
          keys: [...keys, "P"],
          uses: [...uses, "P"],
        };
      if (at > 0)
        yield {
          cells: line ? flat.line(at - 1) : [at - 1],
          keys: [...keys, "p"],
          uses: [...uses, "p"],
        };
    }
  }

  /** The keys that type a text, some with a register put into it. */
  private *typings(
    node: Node,
    text: string,
  ): Generator<{ keys: Key[]; uses: NormalCommand[] }> {
    yield { keys: Array.from(text), uses: [] };
    for (const { name } of this.holding(
      node,
      (held) => held.length > 2 && text.includes(held),
    )) {
      const held = textIn(node.state, name === '"' ? null : name) ?? "";
      const from = text.indexOf(held);
      yield {
        keys: [
          ...text.slice(0, from),
          "<C-r>",
          name,
          ...text.slice(from + held.length),
        ],
        uses: ["i_<C-r>"],
      };
    }
  }

  private *types(
    node: Node,
    flat: Flat,
    at: number,
    added: string,
  ): Generator<Command> {
    const line = added.endsWith("\n");
    const body = line ? added.slice(0, -1) : added;
    if (body.includes("\n")) return;
    if (line) {
      if (!flat.atStart(at)) return;
      // With the indent typed, or left to 'autoindent'.
      for (const text of new Set([body, body.trimStart()]))
        for (const { keys, uses } of this.typings(node, text)) {
          const rest = [...keys, "<Esc>"];
          if (at < flat.text.length)
            yield {
              cells: flat.line(at),
              keys: ["O", ...rest],
              uses: ["O", ...uses],
            };
          if (at > 0)
            yield {
              cells: flat.line(at - 1),
              keys: ["o", ...rest],
              uses: ["o", ...uses],
            };
        }
      return;
    }
    for (const { keys, uses } of this.typings(node, body)) {
      const rest = [...keys, "<Esc>"];
      const enter = (cells: number[], command: "i" | "a" | "I" | "A") => ({
        cells,
        keys: [command, ...rest],
        uses: [command, ...uses],
      });
      if (!flat.atEnd(at) || flat.atStart(at)) yield enter([at], "i");
      if (!flat.atStart(at)) yield enter([at - 1], "a");
      if (flat.atEnd(at)) yield enter(flat.line(at), "A");
      yield enter(flat.line(at), "I");
    }
  }

  private *deletes(flat: Flat, from: number, to: number): Generator<Command> {
    const size = to - from;
    const found: Command[] = [...this.covers(flat, from, to, "d")];
    if (size <= hintCountLimit("x"))
      found.push(
        { cells: [from], keys: [...digits(size), "x"], uses: ["x"] },
        { cells: [to], keys: [...digits(size), "X"], uses: ["X"] },
      );
    if (flat.atEnd(to)) found.push({ cells: [from], keys: ["D"], uses: ["D"] });
    for (const command of found) {
      yield command;
      yield {
        cells: command.cells,
        keys: ['"', "_", ...command.keys],
        uses: ['"', ...command.uses],
      };
    }
  }

  private *replaces(
    node: Node,
    flat: Flat,
    from: number,
    to: number,
    added: string,
  ): Generator<Command> {
    const whole = flat.whole(from, to);
    const line = added.endsWith("\n");
    // Over a selection.
    for (const { keys, uses } of this.holding(node, (t) => t === added)) {
      for (const put of ["p", "P"] as const) {
        const over = [...keys, put];
        if (whole && line) {
          yield {
            cells: flat.line(from),
            keys: ["V", ...over],
            uses: ["V", ...uses, put],
          };
        } else if (!whole && !line) {
          for (const span of this.spans(flat, from, to))
            yield {
              ...span,
              keys: ["v", ...span.keys, ...over],
              uses: ["v", ...span.uses, ...uses, put],
            };
          yield* [to - from - 1]
            .filter((n) => n <= hintCountLimit("l"))
            .map((n) => ({
              cells: [from],
              keys: ["v", ...(n > 0 ? [...digits(n), "l"] : []), ...over],
              uses: [
                "v" as const,
                ...(n > 0 ? ["l" as const] : []),
                ...uses,
                put,
              ],
            }));
        }
      }
    }
    // Typed. A changed line keeps its newline.
    if (whole !== line) return;
    const body = whole ? added.slice(0, -1) : added;
    if (body.includes("\n")) return;
    const size = to - from;
    const changes: Command[] = [...this.covers(flat, from, to, "c")];
    if (whole)
      changes.push({ cells: flat.line(from), keys: ["S"], uses: ["S"] });
    else if (size <= hintCountLimit("s"))
      changes.push({
        cells: [from],
        keys: [...digits(size), "s"],
        uses: ["s"],
      });
    if (flat.atEnd(to))
      changes.push({ cells: [from], keys: ["C"], uses: ["C"] });
    for (const text of new Set([body, whole ? body.trimStart() : body]))
      for (const { keys, uses } of this.typings(node, text))
        for (const change of changes)
          yield {
            cells: change.cells,
            keys: [...change.keys, ...keys, "<Esc>"],
            uses: [...change.uses, ...uses],
          };
  }
}

/**
 * The ways to see `next` as `text` with one stretch replaced: text put in
 * or taken out wherever that gives the same, and what differs, as it is
 * and as whole words.
 */
export function alignments(
  text: string,
  next: string,
): { from: number; to: number; added: string }[] {
  const found: { from: number; to: number; added: string }[] = [];
  const grown = next.length - text.length;
  const short = Math.min(text.length, next.length);
  for (let from = 0; from <= short; from++) {
    if (text.slice(0, from) !== next.slice(0, from)) break;
    if (grown > 0 && text.slice(from) === next.slice(from + grown))
      found.push({ from, to: from, added: next.slice(from, from + grown) });
    if (grown < 0 && text.slice(from - grown) === next.slice(from))
      found.push({ from, to: from - grown, added: "" });
  }
  if (found.length > 0) return found;
  let pre = 0;
  while (pre < short && text.charAt(pre) === next.charAt(pre)) pre++;
  let post = 0;
  while (
    post < short - pre &&
    text.charAt(text.length - 1 - post) === next.charAt(next.length - 1 - post)
  )
    post++;
  const cut = (a: number, b: number) =>
    found.push({
      from: a,
      to: text.length - b,
      added: next.slice(a, next.length - b),
    });
  cut(pre, post);
  const word = /\w/;
  let [a, b] = [pre, post];
  while (a > 0 && word.test(text.charAt(a - 1))) a--;
  while (b > 0 && word.test(text.charAt(text.length - b))) b--;
  if (a !== pre || b !== post) cut(a, b);
  return found;
}
