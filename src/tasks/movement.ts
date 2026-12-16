/**
 * Move-to-target tasks. Each task asks for the cursor to reach a target
 * cell, chosen so that its fewest-keystroke solution takes 2 to 8 keys and
 * uses the skill group whose turn it is.
 *
 * Tasks run on the same text, each starting where the last one's target
 * was, and the text changes every few tasks. Every task starts from a placed
 * cursor (no remembered column or search), so tasks can be made ahead of
 * time and the hint is right whatever path the user took.
 */
import { CORPUS, features, type Snippet } from "@/content/corpus";
import { allowedCommands, group, type GroupId } from "@/skills/catalog";
import {
  MovementSolver,
  bestByPosition,
  placedCursor,
  planTo,
  type MoveStep,
} from "@/solver/movement";
import type { EditorOptions, Position } from "@/vim";
import { pick, pickWeighted, shuffle, type Random } from "./random";

/** Indent settings of the practice editor: four spaces. */
export const PRACTICE_OPTIONS: EditorOptions = {
  tabstop: 4,
  shiftwidth: 4,
  expandtab: true,
};

export const MIN_KEYS = 2;
export const MAX_KEYS = 8;
/** Tasks on one text before the stream moves to another. */
export const TASKS_PER_TEXT = 5;

/** How often each optimal length is picked: mostly short hops. */
const LENGTH_WEIGHTS = new Map<number, number>([
  [2, 20],
  [3, 22],
  [4, 20],
  [5, 14],
  [6, 11],
  [7, 7],
  [8, 6],
]);

export interface MoveTask {
  readonly snippetId: string;
  readonly lines: readonly string[];
  readonly start: Position;
  readonly target: Position;
  /** The fewest-keystroke solution, shown as the hint. */
  readonly hint: readonly MoveStep[];
  readonly optimal: number;
  /** The groups the hint uses, for the per-skill breakdown. */
  readonly groups: readonly GroupId[];
}

export class NoTaskError extends Error {
  constructor() {
    super("The selected skills cannot make movement tasks on any text");
    this.name = "NoTaskError";
  }
}

/** What a group needs from a text to have something to practice. */
function suits(groupId: GroupId, snippet: Snippet): boolean {
  const f = features(snippet.lines);
  switch (groupId) {
    case "sentences-paragraphs":
      return f.paragraphs || f.sentences;
    case "matching-pair":
      return f.brackets;
    default:
      return true;
  }
}

/** Texts that suit the most selected groups, for variety among equals. */
export function fittingSnippets(
  groups: readonly GroupId[],
  corpus: readonly Snippet[] = CORPUS,
): Snippet[] {
  const score = (s: Snippet) => groups.filter((g) => suits(g, s)).length;
  const top = Math.max(...corpus.map(score));
  return corpus.filter((s) => score(s) === top);
}

interface Candidate {
  readonly target: Position;
  readonly hint: readonly MoveStep[];
  readonly optimal: number;
  readonly groups: readonly GroupId[];
}

/**
 * Picks a target from `start` on one text, or null when no cell is 2 to 8
 * keys away with these skills.
 */
function pickTarget(
  solver: MovementSolver,
  lines: readonly string[],
  start: Position,
  focusOrder: readonly GroupId[],
  exclude: ReadonlySet<string>,
  random: Random,
): Candidate | null {
  const reached = solver.explore(placedCursor(start.line, start.col), MAX_KEYS);
  const candidates: Candidate[] = [];
  for (const [pos, id] of bestByPosition(reached)) {
    const node = reached.get(id);
    if (!node || node.keystrokes < MIN_KEYS || exclude.has(pos)) continue;
    const { line, col } = node.state;
    // A highlighted blank between words is hard to see; empty lines are fine.
    if ((lines[line] ?? "").charAt(col) === " ") continue;
    const plan = planTo(reached, id);
    candidates.push({
      target: { line, col },
      hint: plan.steps,
      optimal: plan.keystrokes,
      groups: [...new Set(plan.steps.map((s) => s.group))],
    });
  }
  if (candidates.length === 0) return null;
  // The first group in turn that some candidate exercises.
  const focused =
    focusOrder
      .map((g) => candidates.filter((c) => c.groups.includes(g)))
      .find((list) => list.length > 0) ?? candidates;
  const lengths = new Map<number, number>();
  for (const c of focused) {
    lengths.set(c.optimal, LENGTH_WEIGHTS.get(c.optimal) ?? 1);
  }
  const length = pickWeighted(random, lengths);
  return pick(
    random,
    focused.filter((c) => c.optimal === length),
  );
}

/** A random non-blank cell to start a text from. */
function randomStart(lines: readonly string[], random: Random): Position {
  const cells: Position[] = [];
  lines.forEach((text, line) => {
    for (let col = 0; col < text.length; col++) {
      if (text.charAt(col) !== " ") cells.push({ line, col });
    }
  });
  return cells.length > 0 ? pick(random, cells) : { line: 0, col: 0 };
}

/** Cycles through the selected groups in a shuffled order. */
class FocusCycle {
  private order: GroupId[] = [];

  constructor(
    private readonly groups: readonly GroupId[],
    private readonly random: Random,
  ) {}

  /** The groups in turn order, starting with the one whose turn it is. */
  next(): GroupId[] {
    if (this.order.length === 0) this.order = shuffle(this.random, this.groups);
    const first = this.order.shift();
    return first === undefined
      ? [...this.groups]
      : [first, ...this.groups.filter((g) => g !== first)];
  }
}

/** An endless stream of movement tasks for the selected groups. */
export class MovementTaskStream {
  private readonly allowed;
  private readonly focus: FocusCycle;
  private readonly snippets: Snippet[];
  private snippet: Snippet | null = null;
  private solver: MovementSolver | null = null;
  private cursor: Position = { line: 0, col: 0 };
  private onText = 0;

  constructor(
    private readonly groups: readonly GroupId[],
    private readonly random: Random,
    corpus: readonly Snippet[] = CORPUS,
  ) {
    if (groups.length === 0) throw new NoTaskError();
    for (const g of groups) group(g);
    this.allowed = allowedCommands(groups);
    this.focus = new FocusCycle(groups, random);
    this.snippets = fittingSnippets(groups, corpus);
  }

  private switchText(): void {
    const others = this.snippets.filter((s) => s !== this.snippet);
    this.snippet = pick(
      this.random,
      others.length > 0 ? others : this.snippets,
    );
    this.solver = new MovementSolver(
      this.snippet.lines,
      this.allowed,
      PRACTICE_OPTIONS,
    );
    this.cursor = randomStart(this.snippet.lines, this.random);
    this.onText = 0;
  }

  next(): MoveTask {
    const order = this.focus.next();
    for (let attempt = 0; attempt < this.snippets.length * 3; attempt++) {
      if (!this.snippet || !this.solver || this.onText >= TASKS_PER_TEXT) {
        this.switchText();
      }
      const snippet = this.snippet;
      const solver = this.solver;
      if (!snippet || !solver) break;
      const start = this.cursor;
      const found = pickTarget(
        solver,
        snippet.lines,
        start,
        order,
        new Set(),
        this.random,
      );
      if (!found) {
        // Nothing reachable from here: try another text.
        this.onText = TASKS_PER_TEXT;
        continue;
      }
      this.cursor = found.target;
      this.onText++;
      return { snippetId: snippet.id, lines: snippet.lines, start, ...found };
    }
    throw new NoTaskError();
  }
}

/**
 * A document for the "clear a document" goal: one text with `count` tasks in
 * a fixed order, each target a different cell.
 */
export function movementDocument(
  groups: readonly GroupId[],
  count: number,
  random: Random,
  corpus: readonly Snippet[] = CORPUS,
): MoveTask[] {
  if (groups.length === 0) throw new NoTaskError();
  const allowed = allowedCommands(groups);
  const focus = new FocusCycle(groups, random);
  const snippets = shuffle(random, fittingSnippets(groups, corpus));
  for (const snippet of snippets) {
    const solver = new MovementSolver(snippet.lines, allowed, PRACTICE_OPTIONS);
    let start = randomStart(snippet.lines, random);
    const used = new Set<string>([`${start.line}:${start.col}`]);
    const tasks: MoveTask[] = [];
    while (tasks.length < count) {
      const found = pickTarget(
        solver,
        snippet.lines,
        start,
        focus.next(),
        used,
        random,
      );
      if (!found) break;
      tasks.push({
        snippetId: snippet.id,
        lines: snippet.lines,
        start,
        ...found,
      });
      used.add(`${found.target.line}:${found.target.col}`);
      start = found.target;
    }
    if (tasks.length === count) return tasks;
  }
  throw new NoTaskError();
}
