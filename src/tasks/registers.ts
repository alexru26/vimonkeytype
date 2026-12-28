/**
 * Register tasks, whose hints use a register other than the unnamed one:
 *
 * - scatter: yank two words and put each somewhere else, in one trip;
 * - gather: collect words or lines with `"ayw` and `"Ayw`, and put them all
 *   in one place;
 * - replace: put one word in the place of two others, keeping it across
 *   the deletes with `"0P` or `"_dw`;
 * - insert put: type text around a yanked word with `<C-r>"` in Insert mode.
 *
 * Registers cost keys to name, so they only win where they save a long trip.
 * The makers look for places like that by how far apart things are, and the
 * copy planner types their outlines the shortest way. A task is only made
 * when the planner then finds no plan as short without the register.
 */
import type { Snippet } from "@/content/snippet";
import type { GroupId } from "@/skills/catalog";
import {
  CopyPlanner,
  type CopyJob,
  type Site,
  type Stage,
} from "@/solver/copy";
import { flatText, sameLines } from "@/solver/diff";
import type { EditSolver } from "@/solver/edit";
import { placedCursor } from "@/solver/movement";
import {
  createState,
  step,
  type EditorOptions,
  type EditorState,
  type NormalCommand,
  type Position,
} from "@/vim";
import type { EditCandidate } from "./edit";
import { typedText } from "./edit";
import { pick, shuffle, type Random } from "./random";

/** The longest register task. */
export const MAX_REGISTER_KEYS = 24;
/** Plans looked for before giving up on a place, fewer when they are slow. */
const PLANS = 4;
const SLOW_PLANS = 2;
/** Places looked at for each plan, and how many good ones are enough. */
const LOOKS = 40;
const ENOUGH = 5;
/** Searches for moves spent on places for each plan. */
const SEARCHES = 40;
const SLOW_SEARCHES = 15;
/** Searches after which no other plan is looked for, when they are slow. */
const MOST_SLOW_SEARCHES = 40;
/** The shortest word copied. */
const MIN_WORD = 3;

/** A word with the space after it, or a line with its newline. */
interface Unit extends Position {
  readonly at: number;
  readonly text: string;
}

/** A job, and how many keys the register is expected to save. */
interface Idea {
  readonly job: CopyJob;
  /** The ways to use the register. */
  readonly outlines: readonly (readonly Stage[])[];
  readonly saves: number;
}

const byPlace = (a: Site, b: Site) => a.at - b.at;

/** Makes register tasks for one set of selected commands. */
export class RegisterMaker {
  private readonly planner: CopyPlanner;
  private readonly options: EditorOptions | undefined;

  constructor(
    private readonly allowed: ReadonlySet<NormalCommand>,
    solver: EditSolver,
    private readonly random: Random,
  ) {
    this.planner = new CopyPlanner(allowed, solver);
    this.options = solver.options;
  }

  private has(...commands: NormalCommand[]): boolean {
    return commands.every((c) => this.allowed.has(c));
  }

  /** A named register task from `start`, or null when none was found. */
  registers(lines: readonly string[], start: Position): EditCandidate | null {
    if (!this.has('"', "y", "p", "P")) return null;
    const words = this.words(lines);
    const kinds = [
      () => this.scatter(lines, start, words),
      () => this.gather(lines, start, words),
    ];
    if (this.has("d")) kinds.push(() => this.replace(lines, start, words));
    // With `d`, one yank from the first line to the last and deletes of
    // what is between are as short.
    else kinds.push(() => this.gather(lines, start, this.wholeLines(lines)));
    return this.best(kinds, "named-registers");
  }

  /** An insert-mode put task from `start`, or null when none was found. */
  insertPut(
    snippet: Snippet,
    lines: readonly string[],
    start: Position,
  ): EditCandidate | null {
    if (!this.has("y", "i_<C-r>")) return null;
    const words = this.words(lines);
    return this.best(
      [() => this.around(snippet, lines, start, words)],
      "insert-put",
    );
  }

  /** The first idea, of those that promise most, that needs `focus`. */
  private best(
    kinds: readonly (() => Idea | null)[],
    focus: GroupId,
  ): EditCandidate | null {
    const order = shuffle(this.random, kinds);
    const plans = this.planner.slow ? SLOW_PLANS : PLANS;
    const begun = this.planner.looks;
    for (let n = 0; n < plans; n++) {
      if (this.planner.slow && this.planner.looks - begun > MOST_SLOW_SEARCHES)
        return null;
      const kind = order[n % order.length];
      let idea: Idea | null = null;
      const most =
        this.planner.looks + (this.planner.slow ? SLOW_SEARCHES : SEARCHES);
      for (let look = 0, good = 0; look < LOOKS && good < ENOUGH; look++) {
        if (this.planner.looks > most) break;
        const other = kind?.() ?? null;
        if (!other || other.saves <= 0) continue;
        good++;
        if (other.saves > (idea?.saves ?? 0)) idea = other;
      }
      const task = idea && this.task(idea, focus);
      if (task) return task;
    }
    return null;
  }

  private task({ job, outlines }: Idea, focus: GroupId): EditCandidate | null {
    const plan = this.planner.follow(job, outlines, MAX_REGISTER_KEYS);
    if (!plan) return null;
    const { reach, steps, anchor, end } = plan;
    if (sameLines(end.lines, job.lines)) return null;
    const hint = [...reach, ...steps];
    if (!hint.some((s) => s.groups.includes(focus))) return null;
    let typed: EditorState = createState(job.lines, job.start, this.options);
    for (const key of hint.flatMap((s) => s.keys))
      typed = step(typed, key).state;
    if (
      typed.mode !== "normal" ||
      typed.pending.length > 0 ||
      !sameLines(typed.lines, end.lines) ||
      typed.cursor.line !== end.cursor.line ||
      typed.cursor.col !== end.cursor.col
    )
      return null;
    if (this.planner.matched(job, focus, plan.keystrokes)) return null;
    return {
      kind: "edit",
      target: end.lines,
      hint,
      optimal: plan.keystrokes,
      groups: [...new Set(hint.flatMap((s) => s.groups))],
      end: { line: end.cursor.line, col: end.cursor.col },
      shape: "fixed",
      fixed: { anchor, steps },
      edits: job.sites.length,
      visual: null,
    };
  }

  /** The words with a space after them. */
  private words(lines: readonly string[]): Unit[] {
    const found: Unit[] = [];
    let at = 0;
    lines.forEach((text, line) => {
      for (const match of text.matchAll(/\w+ (?=\S)/g))
        if (match[0].length > MIN_WORD)
          found.push({
            line,
            col: match.index,
            at: at + match.index,
            text: match[0],
          });
      at += text.length + 1;
    });
    return found;
  }

  private wholeLines(lines: readonly string[]): Unit[] {
    const found: Unit[] = [];
    let at = 0;
    lines.forEach((text, line) => {
      if (text.trim() !== "" && line < lines.length - 1)
        found.push({ line, col: 0, at, text: `${text}\n` });
      at += text.length + 1;
    });
    return found;
  }

  /** Keys from one place to another, or one more than looked at. */
  private hop(lines: readonly string[], from: Position, to: Unit): number {
    const reached = this.planner.reached(
      lines,
      placedCursor(from.line, from.col),
    );
    if (!to.text.endsWith("\n"))
      return (
        reached.get(`${to.line}:${to.col}`)?.keystrokes ?? this.planner.hop + 1
      );
    let least = this.planner.hop + 1;
    for (let col = 0; col < Math.max(to.text.length - 1, 1); col++)
      least = Math.min(
        least,
        reached.get(`${to.line}:${col}`)?.keystrokes ?? least,
      );
    return least;
  }

  /** Units within `most` keys of a place, and at least `least`. */
  private near(
    lines: readonly string[],
    from: Position,
    units: readonly Unit[],
    least: number,
    most: number,
  ): Unit[] {
    return units.filter((u) => {
      const keys = this.hop(lines, from, u);
      return keys >= least && keys <= most;
    });
  }

  /** The keys of a trip through places in order. */
  private trip(
    lines: readonly string[],
    start: Position,
    stops: readonly Unit[],
  ): number {
    let from = start;
    let keys = 0;
    for (const stop of stops) {
      keys += this.hop(lines, from, stop);
      from = stop;
    }
    return keys;
  }

  /** Two units close together, the first of them close to the cursor. */
  private two(
    lines: readonly string[],
    start: Position,
    units: readonly Unit[],
  ): [Unit, Unit] | null {
    const first = this.some(
      this.near(lines, start, units, 0, this.planner.hop),
    );
    if (!first) return null;
    const second = this.some(
      this.near(lines, first, units, 1, 2).filter((u) => u.text !== first.text),
    );
    return second ? [first, second] : null;
  }

  private some<T>(items: readonly T[]): T | null {
    return items.length > 0 ? pick(this.random, items) : null;
  }

  /** Yank two words, then put each before a word somewhere else. */
  private scatter(
    lines: readonly string[],
    start: Position,
    words: readonly Unit[],
  ): Idea | null {
    const taken = this.two(lines, start, words);
    if (!taken) return null;
    const [a, b] = taken;
    const p = this.some(
      this.near(lines, b, words, this.planner.hop - 1, this.planner.hop + 1),
    );
    if (!p) return null;
    const q = this.some(this.near(lines, p, words, 1, 3));
    if (!q || q === a || q === b) return null;
    const trip = (...stops: Unit[]) => this.trip(lines, start, stops);
    const saves =
      Math.min(trip(a, p, b, q), trip(b, q, a, p)) -
      4 -
      Math.min(trip(a, b, p, q), trip(b, a, p, q), trip(a, b, q, p));
    const all = [this.span(lines, taken)];
    const site = (at: Unit, unit: Unit): Site => ({
      at: at.at,
      from: "",
      goal: unit.text,
      between: [...all, ...this.joined(taken)],
      pieces: [unit.text],
      typed: 0,
    });
    const sites = [site(p, a), site(q, b)].sort(byPlace);
    const put = (unit: Unit): Stage => ({
      site: sites.findIndex((s) => s.goal === unit.text),
      holds: unit.text,
    });
    const outlines = [
      [a, b],
      [b, a],
    ].flatMap(([x, y]): Stage[][] => {
      if (!x || !y) return [];
      const yanks = [
        { take: x.text, name: "a" },
        { take: y.text, name: null },
      ];
      return [
        [...yanks, put(x), put(y)],
        [...yanks, put(y), put(x)],
      ];
    });
    return {
      saves,
      outlines,
      job: {
        lines,
        start,
        sites,
        takes: [a.text, b.text, ...all],
      },
    };
  }

  /** Collect words or lines, then put them all in one place. */
  private gather(
    lines: readonly string[],
    start: Position,
    units: readonly Unit[],
  ): Idea | null {
    const taken = this.two(lines, start, units);
    if (!taken) return null;
    const [a, b] = taken;
    const lined = a.text.endsWith("\n");
    // Lines next to each other are one yank.
    if (lined && Math.abs(a.line - b.line) < 2) return null;
    let all = [a, b];
    if (this.random() < 0.4) {
      const c = this.some(this.near(lines, b, units, 1, 2));
      if (c && c.text !== a.text && c.text !== b.text)
        if (!lined || all.every((u) => Math.abs(u.line - c.line) > 1))
          all = [a, b, c];
    }
    const last = all[all.length - 1] ?? b;
    const far = this.near(
      lines,
      last,
      units,
      lined ? 2 : 3,
      this.planner.hop + 1,
    );
    const to = this.some(far.filter((u) => !all.includes(u)));
    if (!to) return null;
    const goal = all.map((u) => u.text).join("");
    const saves =
      this.trip(
        lines,
        start,
        all.flatMap((u) => [u, to]),
      ) -
      (all.length + 1) -
      this.trip(lines, start, [...all, to]);
    // Units that follow each other in the text are one yank.
    const text = `${flatText(lines)}\n`;
    if (all.some((u, i) => i > 0 && text.includes(all[i - 1]?.text + u.text)))
      return null;
    // One yank from any of them to another, put with the rest around it.
    const spans = all.flatMap((u, i) =>
      all.slice(i + 1).map((other) => ({
        text: this.span(lines, [u, other]),
        rest: all.filter((o) => o !== u && o !== other).map((o) => o.text),
      })),
    );
    const partly = spans.flatMap(({ text: span, rest }) => [
      span,
      ...rest.flatMap((r) => [span + r, r + span]),
    ]);
    const takes = new Set([
      ...all.map((u) => u.text),
      ...spans.map((s) => s.text),
      this.span(lines, all),
    ]);
    const outline: Stage[] = [
      ...all.map((u, i) => ({ take: u.text, name: i === 0 ? "a" : "A" })),
      { site: 0, holds: goal },
    ];
    return {
      saves,
      outlines: [outline],
      job: {
        lines,
        start,
        sites: [
          {
            at: to.at,
            from: "",
            goal,
            between: [...takes, ...this.joined(all), ...partly],
            pieces: all.map((u) => u.text),
            typed: 0,
          },
        ],
        takes: [...takes],
      },
    };
  }

  /** Put one word in the place of two others. */
  private replace(
    lines: readonly string[],
    start: Position,
    words: readonly Unit[],
  ): Idea | null {
    const word = this.some(this.near(lines, start, words, 0, this.planner.hop));
    if (!word) return null;
    const others = words.filter((u) => u.text !== word.text);
    const p = this.some(
      this.near(lines, word, others, 1, this.planner.hop + 1),
    );
    if (!p) return null;
    const q = this.some(this.near(lines, p, others, 4, this.planner.hop + 1));
    if (!q) return null;
    const bare = word.text.trimEnd();
    const site = (u: Unit): Site => ({
      at: u.at,
      from: u.text,
      goal: word.text,
      between: ["", " ", word.text + u.text, bare + u.text],
      pieces: [word.text],
      typed: 0,
    });
    const sites = [site(p), site(q)].sort(byPlace);
    // With its space: put before the delete, or after it.
    const spaced = sites.map((s, i): Stage[][] => [
      [
        { site: i, holds: word.text + s.from },
        { site: i, holds: s.goal },
      ],
      [
        { site: i, holds: "" },
        { site: i, holds: s.goal },
      ],
    ]);
    // Without: put where the word was, or over it.
    const over = sites.map((s, i): Stage[][] => [
      [
        { site: i, holds: " " },
        { site: i, holds: s.goal },
      ],
      [{ site: i, holds: s.goal }],
    ]);
    const first = p.at < q.at ? 0 : 1;
    const outlines = [
      { take: word.text, ways: spaced },
      { take: bare, ways: over },
    ].flatMap(({ take, ways }) =>
      (ways[first] ?? []).flatMap((one) =>
        (ways[1 - first] ?? []).map((other): Stage[] => [
          { take, name: null },
          ...one,
          ...other,
        ]),
      ),
    );
    return {
      saves:
        this.trip(lines, start, [word, p, q, p]) -
        3 -
        this.trip(lines, start, [word, p, q]),
      outlines,
      job: { lines, start, sites, takes: [word.text, bare] },
    };
  }

  /** Type a new line, or more of one, with a yanked word in it. */
  private around(
    snippet: Snippet,
    lines: readonly string[],
    start: Position,
    words: readonly Unit[],
  ): Idea | null {
    const word = this.some(this.near(lines, start, words, 0, this.planner.hop));
    const to = Math.floor(this.random() * lines.length);
    const line = lines[to] ?? "";
    if (!word || line.trim() === "" || to === word.line) return null;
    const inserts = (["A", "I", "o"] as const).filter((c) => this.has(c));
    const insert = this.some(inserts);
    // The next line down has to be there to open one before it.
    if (!insert || (insert === "o" && to === lines.length - 1)) return null;
    const bare = word.text.trimEnd();
    const pre = typedText(this.random, snippet, 3).join("");
    const post = typedText(this.random, snippet, 3).join("");
    const indent = line.length - line.trimStart().length;
    const from = flatText(lines.slice(0, to)).length + (to > 0 ? 1 : 0);
    const ends = insert === "o" ? "\n" : "";
    const lead = insert === "o" ? line.slice(0, indent) : "";
    const held = (text: string) => `${lead}${text}${ends}`;
    const at =
      insert === "I"
        ? from + indent
        : from + line.length + (insert === "o" ? 1 : 0);
    const reached = this.trip(lines, start, [word]);
    return {
      // Typing it all takes no trip, but the word's own keys.
      saves: bare.length - reached - 3,
      outlines: [
        [
          { take: bare, name: null },
          { site: 0, holds: held(pre + bare + post) },
        ],
      ],
      job: {
        lines,
        start,
        sites: [
          {
            at,
            from: "",
            goal: held(pre + bare + post),
            between: [pre + post, bare, pre + bare, bare + post, pre, post].map(
              held,
            ),
            pieces: [bare],
            typed: pre.length + post.length,
          },
        ],
        takes: [bare],
      },
    };
  }

  /** The text from the first unit to the end of the last. */
  private span(lines: readonly string[], units: readonly Unit[]): string {
    const from = Math.min(...units.map((u) => u.at));
    const to = Math.max(...units.map((u) => u.at + u.text.length));
    return `${flatText(lines)}\n`.slice(from, to);
  }

  /** Two or more of the units one after the other, in any order. */
  private joined(units: readonly Unit[]): string[] {
    const found = new Set<string>();
    const add = (text: string, left: readonly Unit[]) => {
      if (left.length < units.length - 1) found.add(text);
      for (const u of left)
        add(
          text + u.text,
          left.filter((o) => o !== u),
        );
    };
    add("", units);
    return [...found];
  }
}
