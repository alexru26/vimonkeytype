/**
 * The skill catalog: categories, their skill groups, and which group every
 * engine command belongs to. The skill picker, blocking, the solver and the
 * hints all read from here.
 */
import type { NormalCommand } from "@/vim";

export type CategoryId =
  | "movement"
  | "insertion"
  | "editing"
  | "text-objects"
  | "visual"
  | "registers"
  | "ex"
  | "neovim"
  | "plugins";

export type GroupId =
  | "basic-movement"
  | "word-motions"
  | "bigword-motions"
  | "line-positions"
  | "find-in-line"
  | "line-jumps"
  | "sentences-paragraphs"
  | "matching-pair"
  | "insert-append"
  | "open-line";

export interface SkillGroup {
  readonly id: GroupId;
  readonly category: CategoryId;
  /** Shown in the skill picker. */
  readonly name: string;
  /** The heading the group is listed under within its category. */
  readonly section: string;
  /** The keys listed next to the group, in vim notation. */
  readonly keys: readonly string[];
}

export interface Category {
  readonly id: CategoryId;
  readonly name: string;
}

/**
 * The categories the skill picker offers, in order. Ones without practice
 * groups yet show as coming in a later milestone.
 */
export const CATEGORIES: readonly Category[] = [
  { id: "movement", name: "movement" },
  { id: "insertion", name: "insertion" },
  { id: "editing", name: "editing" },
  { id: "text-objects", name: "text objects" },
  { id: "visual", name: "visual" },
];

/** Groups in catalog order. Later milestones add the rest of the plan's catalog. */
export const GROUPS: readonly SkillGroup[] = [
  {
    id: "basic-movement",
    category: "movement",
    name: "basic movement",
    section: "basic and word movement",
    keys: ["h", "j", "k", "l", "+", "-"],
  },
  {
    id: "word-motions",
    category: "movement",
    name: "word motions",
    section: "basic and word movement",
    keys: ["w", "b", "e", "ge"],
  },
  {
    id: "bigword-motions",
    category: "movement",
    name: "WORD motions",
    section: "basic and word movement",
    keys: ["W", "B", "E", "gE"],
  },
  {
    id: "line-positions",
    category: "movement",
    name: "line positions",
    section: "within a line",
    keys: ["0", "^", "$", "g_"],
  },
  {
    id: "find-in-line",
    category: "movement",
    name: "find in line",
    section: "within a line",
    keys: ["f", "F", "t", "T", ";", ","],
  },
  {
    id: "line-jumps",
    category: "movement",
    name: "line jumps",
    section: "across lines",
    keys: ["gg", "G", "{n}G"],
  },
  {
    id: "sentences-paragraphs",
    category: "movement",
    name: "sentences and paragraphs",
    section: "across lines",
    keys: ["(", ")", "{", "}"],
  },
  {
    id: "matching-pair",
    category: "movement",
    name: "matching pair",
    section: "across lines",
    keys: ["%"],
  },
  {
    id: "insert-append",
    category: "insertion",
    name: "insert and append",
    section: "insert text",
    keys: ["i", "a", "I", "A"],
  },
  {
    id: "open-line",
    category: "insertion",
    name: "open line",
    section: "insert text",
    keys: ["o", "O"],
  },
];

const BY_ID = new Map(GROUPS.map((group) => [group.id, group]));

export function group(id: GroupId): SkillGroup {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown skill group ${id}`);
  return found;
}

export function isGroupId(value: unknown): value is GroupId {
  return BY_ID.has(value as GroupId);
}

/** How a count changes what a command does. */
export type CountKind =
  /** The command runs `count` times over (`3w`). */
  | "repeat"
  /** The count is a line number (`5G`). */
  | "line"
  /** The count is a percentage of the file (`50%`). */
  | "percent"
  /** The count does nothing (`0` cannot take one, `^` ignores it). */
  | "none";

export interface CommandInfo {
  /** The group the command belongs to. `null` is always allowed. */
  readonly group: GroupId | null;
  /**
   * Another spelling of a command in the same group, such as `<Space>` for
   * `l`. Allowed with its group, but never used in hints.
   */
  readonly alias?: true;
  readonly count: CountKind;
  /** The count moves by lines, which relative line numbers show (`5j`). */
  readonly countsLines?: true;
  /**
   * The command's place in the tie-break preference list: between two
   * solutions of the same length with the same number of commands, the one
   * with the lower total wins. Simpler, more common commands rank lower.
   */
  readonly rank: number;
}

/**
 * The largest count a hint uses on a command that does not move by lines.
 * Line counts can be read off the relative line numbers, but counting words
 * or characters by eye stops being practical past a single digit.
 */
export const MAX_SIGHTED_COUNT = 9;

/**
 * The largest count hints use with `command`. A percentage cannot be read off
 * the screen, so hints never count `%`.
 */
export function hintCountLimit(command: NormalCommand): number {
  const info = COMMANDS[command];
  if (info.count === "percent") return 0;
  return info.count === "repeat" && !info.countsLines
    ? MAX_SIGHTED_COUNT
    : Infinity;
}

/** Every engine command, classified. Typed as a record so none is missed. */
export const COMMANDS: Readonly<Record<NormalCommand, CommandInfo>> = {
  h: { group: "basic-movement", count: "repeat", rank: 1 },
  j: {
    group: "basic-movement",
    count: "repeat",
    countsLines: true,
    rank: 1,
  },
  k: {
    group: "basic-movement",
    count: "repeat",
    countsLines: true,
    rank: 1,
  },
  l: { group: "basic-movement", count: "repeat", rank: 1 },
  "<BS>": { group: "basic-movement", alias: true, count: "repeat", rank: 9 },
  "<C-h>": { group: "basic-movement", alias: true, count: "repeat", rank: 9 },
  " ": { group: "basic-movement", alias: true, count: "repeat", rank: 9 },
  "+": {
    group: "basic-movement",
    count: "repeat",
    countsLines: true,
    rank: 2,
  },
  "-": {
    group: "basic-movement",
    count: "repeat",
    countsLines: true,
    rank: 2,
  },
  "<CR>": {
    group: "basic-movement",
    alias: true,
    count: "repeat",
    countsLines: true,
    rank: 9,
  },
  w: { group: "word-motions", count: "repeat", rank: 2 },
  b: { group: "word-motions", count: "repeat", rank: 2 },
  e: { group: "word-motions", count: "repeat", rank: 2 },
  ge: { group: "word-motions", count: "repeat", rank: 4 },
  W: { group: "bigword-motions", count: "repeat", rank: 3 },
  B: { group: "bigword-motions", count: "repeat", rank: 3 },
  E: { group: "bigword-motions", count: "repeat", rank: 3 },
  gE: { group: "bigword-motions", count: "repeat", rank: 5 },
  "0": { group: "line-positions", count: "none", rank: 2 },
  "^": { group: "line-positions", count: "none", rank: 2 },
  $: {
    group: "line-positions",
    count: "repeat",
    countsLines: true,
    rank: 2,
  },
  g_: {
    group: "line-positions",
    count: "repeat",
    countsLines: true,
    rank: 4,
  },
  f: { group: "find-in-line", count: "repeat", rank: 3 },
  F: { group: "find-in-line", count: "repeat", rank: 3 },
  t: { group: "find-in-line", count: "repeat", rank: 4 },
  T: { group: "find-in-line", count: "repeat", rank: 4 },
  ";": { group: "find-in-line", count: "repeat", rank: 3 },
  ",": { group: "find-in-line", count: "repeat", rank: 3 },
  gg: { group: "line-jumps", count: "line", rank: 3 },
  G: { group: "line-jumps", count: "line", rank: 3 },
  "(": { group: "sentences-paragraphs", count: "repeat", rank: 4 },
  ")": { group: "sentences-paragraphs", count: "repeat", rank: 4 },
  "{": { group: "sentences-paragraphs", count: "repeat", rank: 3 },
  "}": { group: "sentences-paragraphs", count: "repeat", rank: 3 },
  "%": { group: "matching-pair", count: "percent", rank: 4 },
  i: { group: "insert-append", count: "repeat", rank: 2 },
  a: { group: "insert-append", count: "repeat", rank: 2 },
  I: { group: "insert-append", count: "repeat", rank: 2 },
  A: { group: "insert-append", count: "repeat", rank: 2 },
  o: { group: "open-line", count: "repeat", rank: 2 },
  O: { group: "open-line", count: "repeat", rank: 2 },
  u: { group: null, count: "repeat", rank: 1 },
  "<C-r>": { group: null, count: "repeat", rank: 1 },
};

/** The commands of the given groups, plus those that are always allowed. */
export function allowedCommands(
  groups: Iterable<GroupId>,
): ReadonlySet<NormalCommand> {
  const selected = new Set(groups);
  return new Set(
    (Object.keys(COMMANDS) as NormalCommand[]).filter((command) => {
      const owner = COMMANDS[command].group;
      return owner === null || selected.has(owner);
    }),
  );
}

/** Groups the M2 skill picker offers: movement only. */
export const PRACTICE_GROUPS: readonly SkillGroup[] = GROUPS.filter(
  (g) => g.category === "movement",
);

/** The groups of a category that tasks can practice today. */
export function practiceGroups(category: CategoryId): readonly SkillGroup[] {
  return PRACTICE_GROUPS.filter((g) => g.category === category);
}

/** The selection a first-time visitor starts with. */
export const DEFAULT_GROUPS: readonly GroupId[] = [
  "basic-movement",
  "word-motions",
];
