/**
 * Ex tasks: a change to make with an ex command, which the statusline names.
 *
 * - substitute: a word replaced, or text added or taken out, on one line, a
 *   range of lines or all of them, or the same `:s` made again with `&`;
 * - line operations: a range of lines deleted, moved, copied or shifted;
 * - normal: a short edit made on each line of a range;
 * - global: one of those on every line that matches, or does not.
 *
 * The change is picked at random, and the planner then looks for every ex
 * command the skills have for it. A task is only made when the shortest is
 * the one practiced, so the hint is the way to practice.
 */
import type { Snippet } from "@/content/snippet";
import type { GroupId } from "@/skills/catalog";
import { sameLines } from "@/solver/diff";
import type { EditSolver } from "@/solver/edit";
import {
  ExPlanner,
  normalBody,
  type ExName,
  type ExPlan,
  type ExWay,
} from "@/solver/ex";
import { placedCursor } from "@/solver/movement";
import {
  createState,
  runEx,
  type EditorState,
  type NormalCommand,
  type Position,
} from "@/vim";
import { typedText, type EditCandidate } from "./edit";
import { pick, pickWeighted, type Random } from "./random";

/** The longest ex task. */
export const MAX_EX_KEYS = 24;
/** The shortest: `:d` and `&` alone are too little to practice. */
const MIN_EX_KEYS = 4;
const TRIES = 16;
/** The fewest lines a task may leave when it deletes some. */
const MIN_LINES = 6;

/** How many lines a range has: mostly a few. */
const SIZE_WEIGHTS = new Map<number, number>([
  [1, 2],
  [2, 4],
  [3, 5],
  [4, 4],
  [5, 3],
  [6, 2],
  [8, 1],
]);

/** The command each group practices, or commands for `:g` and `:v`. */
const GROUP_COMMANDS: Readonly<Partial<Record<GroupId, readonly ExName[]>>> = {
  substitute: [":s"],
  "ex-lines": [":d", ":m", ":t", ":>", ":<"],
  "ex-normal": [":norm"],
  "ex-global": [":g", ":v"],
};

/** A change to make: the text after it, and how to find commands for it. */
interface Change {
  readonly after: readonly string[];
  /** The word that was replaced by another. */
  readonly word?: { readonly from: string; readonly to: string };
  /** Commands known to make it, beside those the planner finds. */
  readonly ways?: readonly ExWay[];
}

/** Lines `first` to `last` of a text. */
interface Block {
  readonly first: number;
  readonly last: number;
}

/** An edit for `:norm` to make from the start of each line. */
interface NormalEdit {
  readonly needs: readonly NormalCommand[];
  readonly keys: (typed: () => string) => string;
}

const NORMAL_EDITS: readonly NormalEdit[] = [
  { needs: ["A"], keys: (typed) => `A${typed()}` },
  { needs: ["A"], keys: () => "A;" },
  { needs: ["I"], keys: (typed) => `I${typed()} ` },
  { needs: ["$", "x"], keys: () => "$x" },
  { needs: ["^", "x"], keys: () => "^x" },
  { needs: ["x"], keys: () => "x" },
  { needs: ["~"], keys: () => "~" },
  { needs: ["^", "~"], keys: () => "^~" },
  { needs: ["gU"], keys: () => "gUU" },
  { needs: ["gu"], keys: () => "guu" },
  { needs: ["g~"], keys: () => "g~~" },
  { needs: ["gU", "w"], keys: () => "gUw" },
  { needs: ["^", "gU", "w"], keys: () => "^gUw" },
  { needs: ["<C-a>"], keys: () => "\x01" },
  { needs: ["<C-x>"], keys: () => "\x18" },
  { needs: ["<C-a>"], keys: () => "10\x01" },
  { needs: ["gc"], keys: () => "gcc" },
  { needs: ["d", "w"], keys: () => "dw" },
  { needs: ["^", "d", "w"], keys: () => "^dw" },
  { needs: ["w", "D"], keys: () => "wD" },
  { needs: ["c", "w"], keys: (typed) => `cw${typed()}` },
];

/** Whether the commands of a group are for more than one line. */
function needsLines(focus: GroupId): boolean {
  return focus === "ex-normal" || focus === "ex-global";
}

/** Whether more than one line changes. */
function changesLines(
  before: readonly string[],
  after: readonly string[],
): boolean {
  if (before.length !== after.length)
    return Math.abs(before.length - after.length) > 1;
  return before.filter((text, line) => text !== after[line]).length > 1;
}

/** Makes ex tasks for one set of selected commands. */
export class ExMaker {
  private readonly planner: ExPlanner;
  private readonly normals: readonly NormalEdit[];

  constructor(
    private readonly allowed: ReadonlySet<NormalCommand>,
    private readonly solver: EditSolver,
    private readonly random: Random,
  ) {
    this.planner = new ExPlanner(allowed, solver);
    this.normals = NORMAL_EDITS.filter((e) =>
      e.needs.every((c) => allowed.has(c)),
    );
  }

  private has(...commands: NormalCommand[]): boolean {
    return commands.every((c) => this.allowed.has(c));
  }

  /** An ex task for `focus` from `start`, or null when none was found. */
  make(
    snippet: Snippet,
    lines: readonly string[],
    start: Position,
    focus: GroupId,
  ): EditCandidate | null {
    const commands = GROUP_COMMANDS[focus];
    if (!commands) return null;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const change = this.change(snippet, lines, start, focus);
      if (!change || sameLines(change.after, lines)) continue;
      // On one line, the keys alone are shorter than `:norm` or `:g`.
      if (this.shrinks(lines, change.after)) continue;
      if (needsLines(focus) && !changesLines(lines, change.after)) continue;
      const task = this.task(lines, start, change, commands);
      if (task) return task;
    }
    return null;
  }

  /** Whether a change leaves too little text for the tasks after it. */
  private shrinks(before: readonly string[], after: readonly string[]) {
    return after.length < before.length && after.length < MIN_LINES;
  }

  private change(
    snippet: Snippet,
    lines: readonly string[],
    start: Position,
    focus: GroupId,
  ): Change | null {
    switch (focus) {
      case "substitute":
        return this.random() < 0.2
          ? this.repeated(snippet, lines)
          : this.substitution(snippet, lines);
      case "ex-lines":
        return this.lineOperation(lines, start);
      case "ex-normal":
        return this.normal(snippet, lines);
      default:
        return this.global(snippet, lines);
    }
  }

  /** The task for `change`, if its shortest command is one of `commands`. */
  private task(
    lines: readonly string[],
    start: Position,
    { after, word, ways: known }: Change,
    commands: readonly ExName[],
  ): EditCandidate | null {
    const ways = [...(known ?? []), ...this.planner.ways(lines, after, word)];
    if (!ways.some((way) => commands.includes(way.name))) return null;
    const cursor = placedCursor(start.line, start.col);
    const plan = this.planner.solve(lines, cursor, ways, after, MAX_EX_KEYS);
    if (!plan || !commands.includes(plan.way.name)) return null;
    if (plan.keystrokes < MIN_EX_KEYS) return null;
    const command = plan.way.name;
    return {
      kind: "edit",
      target: after,
      ...planned(plan),
      shape: "fixed",
      edits: 1,
      visual: null,
      // From another cursor another command could be shorter, but the
      // statusline goes on naming this one.
      ex: { command, ways: ways.filter((way) => way.name === command) },
    };
  }

  /** `count` lines in a row from somewhere, all of which pass `test`. */
  private block(
    lines: readonly string[],
    count: number,
    test: (text: string) => boolean = () => true,
  ): Block | null {
    const firsts = lines
      .map((_, line) => line)
      .filter(
        (line) =>
          line + count <= lines.length &&
          lines.slice(line, line + count).every(test),
      );
    if (firsts.length === 0) return null;
    const first = pick(this.random, firsts);
    return { first, last: first + count - 1 };
  }

  private size(least = 1): number {
    return Math.max(pickWeighted(this.random, SIZE_WEIGHTS), least);
  }

  /** The text once `line` ran as an ex command. */
  private run(lines: readonly string[], line: string): EditorState {
    const state = createState(lines, { line: 0, col: 0 }, this.solver.options);
    return runEx(state, line);
  }

  /** `change` made on the lines of `block`, or on all of them. */
  private mapped(
    lines: readonly string[],
    block: Block | null,
    change: (text: string) => string,
  ): readonly string[] {
    return lines.map((text, line) =>
      !block || (line >= block.first && line <= block.last)
        ? change(text)
        : text,
    );
  }

  private substitution(
    snippet: Snippet,
    lines: readonly string[],
  ): Change | null {
    const roll = this.random();
    if (roll < 0.25) {
      // Text added to either end of some lines.
      const block = this.block(lines, this.size(2), (t) => t.trim() !== "");
      if (!block) return null;
      const typed = typedText(this.random, snippet, 3).join("");
      const add = pick(this.random, [";", ",", " \\", ` ${typed}`]);
      const lead = pick(this.random, ["# ", "// ", "- ", "> "]);
      const after = this.mapped(lines, block, (text) =>
        roll < 0.12 ? lead + text : text + add,
      );
      return { after };
    }
    const word = this.word(lines, roll < 0.85);
    if (!word) return null;
    const to = roll < 0.85 ? this.otherWord(snippet, word) : "";
    if (to === null) return null;
    const scope = this.random();
    const on = lines.flatMap((text, line) =>
      text.includes(word) ? [line] : [],
    );
    const line = pick(this.random, on);
    const size = this.size(2);
    const block =
      scope < 0.45
        ? null
        : scope < 0.8
          ? {
              first: Math.max(line - Math.floor(this.random() * size), 0),
              last: Math.min(line + size - 1, lines.length - 1),
            }
          : { first: line, last: line };
    return {
      after: this.mapped(lines, block, (text) => text.replaceAll(word, to)),
      word: { from: word, to },
    };
  }

  /** The same `:s` made on two or three lines that are apart. */
  private repeated(snippet: Snippet, lines: readonly string[]): Change | null {
    if (!this.has("&")) return null;
    const word = this.word(lines, true);
    const to = word && this.otherWord(snippet, word);
    if (!word || to === null) return null;
    const on = lines.flatMap((text, line) =>
      text.includes(word) ? [line] : [],
    );
    // A line left alone between them keeps a range from doing it all.
    if (on.length < 3) return null;
    const skipped = on[1 + Math.floor(this.random() * (on.length - 2))];
    const chosen = on.filter((line) => line !== skipped).slice(0, 3);
    const first = chosen[0] ?? 0;
    const after = lines.map((text, line) =>
      chosen.includes(line) ? text.replace(word, () => to) : text,
    );
    const one = lines.map((text, line) =>
      line === first ? (after[line] ?? text) : text,
    );
    const orders = [chosen, [...chosen].reverse()];
    // Each line can take the `:s`, the others `&`.
    const ways = this.planner
      .ways(lines, one, { from: word, to })
      .filter((way) => way.name === ":s" && !/[/#,]g$/.test(way.body));
    return {
      after,
      word: { from: word, to },
      ways: ways.flatMap((way) =>
        orders.map(([at = 0, ...again]) => ({
          ...way,
          range: { first: at, last: at, low: at, high: at },
          again,
        })),
      ),
    };
  }

  /**
   * A word of the text, preferably one on a few lines, or without `whole` a
   * short piece of text around one.
   */
  private word(lines: readonly string[], whole: boolean): string | null {
    let words = lines.flatMap(
      (text) => text.match(whole ? /\w{2,}/g : /\w+[ .(]|[^\w\s]/g) ?? [],
    );
    const text = lines.join("\n");
    // `the` would change `other` too.
    if (whole)
      words = words.filter((w) => !new RegExp(`\\w${w}|${w}\\w`).test(text));
    if (words.length === 0) return null;
    // Picked by how often they are there, so common ones come up more.
    const [a, b] = [pick(this.random, words), pick(this.random, words)];
    const times = (word: string) => words.filter((w) => w === word).length;
    return times(b) > times(a) ? b : a;
  }

  /** A character on most lines, but not on all, for `:v` to look for. */
  private common(lines: readonly string[]): string | null {
    const found = [...new Set(lines.join(""))].filter((ch) => {
      const missing = lines.filter((text) => !text.includes(ch)).length;
      return ch !== " " && missing > 1 && missing * 2 <= lines.length;
    });
    return found.length > 0 ? pick(this.random, found) : null;
  }

  /** Another word of the text's language to put in the place of `word`. */
  private otherWord(snippet: Snippet, word: string): string | null {
    const words = snippet.lines.join(" ").match(/\b\w{2,8}\b/g) ?? [];
    const others = words.filter((other) => other !== word);
    return others.length > 0 ? pick(this.random, others) : null;
  }

  private lineOperation(
    lines: readonly string[],
    start: Position,
  ): Change | null {
    const kind = pick(this.random, ["d", "d", "m", "m", "t", "t", ">", "<"]);
    if (kind === ">" || kind === "<") {
      const block = this.block(lines, this.size(2), (text) =>
        kind === ">" ? text !== "" : /^\s/.test(text),
      );
      if (!block) return null;
      const times = this.random() < 0.8 ? kind : kind + kind;
      return this.ran(lines, block, times);
    }
    const size = this.size();
    // On its own, a line at the cursor is too easy.
    const block = this.block(lines, kind === "d" ? size : Math.min(size, 4));
    if (!block || (size === 1 && block.first === start.line && kind === "d"))
      return null;
    if (block.last - block.first + 1 >= lines.length) return null;
    if (kind === "d") return this.ran(lines, block, "d");
    const places = lines
      .map((_, line) => line)
      .concat(lines.length)
      .filter((to) => kind === "t" || to < block.first || to > block.last + 1);
    const ends = [0, lines.length].filter((to) => places.includes(to));
    if (places.length === 0) return null;
    const to = pick(
      this.random,
      ends.length > 0 && this.random() < 0.3 ? ends : places,
    );
    return this.ran(lines, block, `${kind}${to}`);
  }

  private ran(lines: readonly string[], block: Block, body: string): Change {
    const range = `${block.first + 1},${block.last + 1}`;
    return { after: this.run(lines, range + body).lines };
  }

  /** The body of a `:norm` the skills can do, or null. */
  private normalBody(snippet: Snippet): string | null {
    if (this.normals.length === 0) return null;
    const typed = () => typedText(this.random, snippet, 3).join("");
    return normalBody(pick(this.random, this.normals).keys(typed));
  }

  private normal(snippet: Snippet, lines: readonly string[]): Change | null {
    const body = this.normalBody(snippet);
    if (body === null) return null;
    if (this.random() < 0.3)
      return { after: this.run(lines, `%${body}`).lines };
    const block = this.block(lines, this.size(2), (text) => text !== "");
    return block && this.ran(lines, block, body);
  }

  /** A command on the lines that have some word, or on those without it. */
  private global(snippet: Snippet, lines: readonly string[]): Change | null {
    const inverse = this.random() < 0.4;
    const part =
      (inverse ? this.common(lines) : null) ??
      this.word(lines, this.random() < 0.6);
    if (part === null) return null;
    const matching = new Set(
      lines.flatMap((text, line) => (text.includes(part) ? [line] : [])),
    );
    const others = new Set(
      lines.map((_, line) => line).filter((line) => !matching.has(line)),
    );
    const on = inverse ? others : matching;
    // Lines in a row, or few, are as easy to give as a range.
    const sorted = [...on];
    const apart = sorted.some(
      (line, i) => i > 0 && line - (sorted[i - 1] ?? 0) > 1,
    );
    if (on.size < 2 || !apart || lines.length - on.size < 2) return null;
    // Deleting most of the text would leave little for the next tasks.
    const actions = this.actions(snippet, lines, on).filter(
      ({ body }) => body !== "d" || on.size * 2 <= lines.length,
    );
    if (actions.length === 0) return null;
    const { body, groups } = pick(this.random, actions);
    const ways = this.planner.matching(lines, on, new Set(), body, groups);
    // `:g` is often as short as `:v`; the first of them is the hint.
    if (inverse) ways.reverse();
    const [way] = ways;
    if (!way) return null;
    return { after: this.run(lines, way.body).lines, ways };
  }

  /** What `:g` can do on the lines `on` with the skills selected. */
  private actions(
    snippet: Snippet,
    lines: readonly string[],
    on: ReadonlySet<number>,
  ): { body: string; groups: readonly GroupId[] }[] {
    const actions: { body: string; groups: readonly GroupId[] }[] = [
      { body: "d", groups: [] },
    ];
    if (this.has(":t"))
      for (const body of ["t.", "m0", "m$", ">"])
        actions.push({ body, groups: ["ex-lines"] });
    if (this.has(":s")) {
      const typed = typedText(this.random, snippet, 3).join("");
      const words = [...on].map((line): string[] => [
        ...(lines[line]?.match(/\w{2,}/g) ?? []),
      ]);
      const shared = words.reduce((a, b) => a.filter((w) => b.includes(w)));
      const word = shared.length > 0 ? pick(this.random, shared) : null;
      const bodies = ["s/$/;", `s/^/${typed} `];
      if (word) bodies.push(`s/${word}/${typed}`, `s/${word}/${typed}`);
      for (const body of bodies) actions.push({ body, groups: ["substitute"] });
    }
    const body = this.has(":norm") ? this.normalBody(snippet) : null;
    if (body !== null) {
      const edit: readonly GroupId[] = ["ex-normal"];
      actions.push({ body, groups: edit }, { body, groups: edit });
    }
    return actions;
  }
}

/** What a plan gives a task. */
export function planned({ steps, keystrokes, end }: ExPlan) {
  return {
    hint: steps,
    optimal: keystrokes,
    groups: [...new Set(steps.flatMap((s) => s.groups))],
    end: { line: end.cursor.line, col: end.cursor.col },
  };
}
