/**
 * The skill catalog: categories, their skill groups, and which group every
 * engine command belongs to. The skill picker, blocking, the solver and the
 * hints all read from here.
 */
import type { Flavor, NormalCommand } from "@/vim";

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
  | "search"
  | "screen-scrolling"
  | "marks-jumplist"
  | "insert-append"
  | "open-line"
  | "insert-editing"
  | "insert-put"
  | "single-chars"
  | "replace-mode"
  | "delete-operator"
  | "change-operator"
  | "yank-put"
  | "join"
  | "case-operators"
  | "indent"
  | "dot-repeat"
  | "increment"
  | "word-objects"
  | "quote-objects"
  | "bracket-objects"
  | "tag-objects"
  | "sentence-objects"
  | "visual-char"
  | "visual-line"
  | "visual-block"
  | "visual-extras"
  | "named-registers"
  | "macros"
  | "substitute"
  | "ex-lines"
  | "ex-global"
  | "ex-normal"
  | "commenting"
  | "neovim-mappings"
  | "surround";

export interface SkillGroup {
  readonly id: GroupId;
  readonly category: CategoryId;
  /** Shown in the skill picker. */
  readonly name: string;
  /** The heading the group is listed under within its category. */
  readonly section: string;
  /** The keys listed next to the group, in vim notation. */
  readonly keys: readonly string[];
  /** Only Neovim has the group, by a default mapping or a plugin. */
  readonly neovimOnly?: true;
}

export interface Category {
  readonly id: CategoryId;
  readonly name: string;
}

/** The categories the skill picker offers, in order. */
export const CATEGORIES: readonly Category[] = [
  { id: "movement", name: "movement" },
  { id: "insertion", name: "insertion" },
  { id: "editing", name: "editing" },
  { id: "text-objects", name: "text objects" },
  { id: "visual", name: "visual" },
  { id: "registers", name: "registers" },
  { id: "ex", name: "ex commands" },
  { id: "neovim", name: "neovim" },
  { id: "plugins", name: "plugins" },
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
    id: "search",
    category: "movement",
    name: "search",
    section: "search and jumps",
    keys: ["/", "?", "n", "N", "*", "#"],
  },
  {
    id: "marks-jumplist",
    category: "movement",
    name: "marks and jumplist",
    section: "search and jumps",
    keys: ["m{a-z}", "'{a-z}", "`{a-z}", "''", "``", "<C-o>", "<C-i>"],
  },
  {
    id: "screen-scrolling",
    category: "movement",
    name: "screen and scrolling",
    section: "screen",
    keys: [
      "H",
      "M",
      "L",
      "<C-d>",
      "<C-u>",
      "<C-f>",
      "<C-b>",
      "<C-e>",
      "<C-y>",
      "zz",
      "zt",
      "zb",
    ],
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
  {
    id: "insert-editing",
    category: "insertion",
    name: "insert-mode editing",
    section: "in insert mode",
    keys: ["<C-w>", "<C-u>", "<C-h>"],
  },
  {
    id: "insert-put",
    category: "insertion",
    name: "insert-mode put",
    section: "in insert mode",
    keys: ["<C-r>{reg}"],
  },
  {
    id: "delete-operator",
    category: "editing",
    name: "delete operator",
    section: "operators",
    keys: ["d", "dd", "D"],
  },
  {
    id: "change-operator",
    category: "editing",
    name: "change operator",
    section: "operators",
    keys: ["c", "cc", "C", "s", "S"],
  },
  {
    id: "yank-put",
    category: "editing",
    name: "yank and put",
    section: "operators",
    keys: ["y", "yy", "Y", "p", "P"],
  },
  {
    id: "case-operators",
    category: "editing",
    name: "case operators",
    section: "operators",
    keys: ["gu", "gU", "g~", "guu", "gUU", "g~~"],
  },
  {
    id: "indent",
    category: "editing",
    name: "indent",
    section: "operators",
    keys: [">", "<", ">>", "<<"],
  },
  {
    id: "single-chars",
    category: "editing",
    name: "single characters",
    section: "small edits",
    keys: ["x", "X", "r", "~"],
  },
  {
    id: "replace-mode",
    category: "editing",
    name: "replace mode",
    section: "small edits",
    keys: ["R"],
  },
  {
    id: "join",
    category: "editing",
    name: "join",
    section: "small edits",
    keys: ["J", "gJ"],
  },
  {
    id: "increment",
    category: "editing",
    name: "increment and decrement",
    section: "small edits",
    keys: ["<C-a>", "<C-x>"],
  },
  {
    id: "dot-repeat",
    category: "editing",
    name: "dot repeat",
    section: "repeat",
    keys: ["."],
  },
  {
    id: "word-objects",
    category: "text-objects",
    name: "word objects",
    section: "words and sentences",
    keys: ["iw", "aw", "iW", "aW"],
  },
  {
    id: "sentence-objects",
    category: "text-objects",
    name: "sentence and paragraph objects",
    section: "words and sentences",
    keys: ["is", "as", "ip", "ap"],
  },
  {
    id: "quote-objects",
    category: "text-objects",
    name: "quote objects",
    section: "pairs",
    keys: ['i"', 'a"', "i'", "a'", "i`", "a`"],
  },
  {
    id: "bracket-objects",
    category: "text-objects",
    name: "bracket objects",
    section: "pairs",
    keys: ["i(", "a(", "i[", "a[", "i{", "a{", "i<", "a<"],
  },
  {
    id: "tag-objects",
    category: "text-objects",
    name: "tag objects",
    section: "pairs",
    keys: ["it", "at"],
  },
  {
    id: "visual-char",
    category: "visual",
    name: "characterwise visual",
    section: "select",
    keys: ["v"],
  },
  {
    id: "visual-line",
    category: "visual",
    name: "linewise visual",
    section: "select",
    keys: ["V"],
  },
  {
    id: "visual-block",
    category: "visual",
    name: "blockwise visual",
    section: "select",
    keys: ["<C-v>", "I", "A"],
  },
  {
    id: "visual-extras",
    category: "visual",
    name: "visual extras",
    section: "adjust",
    keys: ["o", "gv"],
  },
  {
    id: "named-registers",
    category: "registers",
    name: "named registers",
    section: "registers",
    keys: ['"a-"z', '"A-"Z', '"0', '"_'],
  },
  {
    id: "macros",
    category: "registers",
    name: "macros",
    section: "macros",
    keys: ["q{reg}", "@{reg}", "@@"],
  },
  {
    id: "substitute",
    category: "ex",
    name: "substitute",
    section: "replace text",
    keys: [":s", ":%s", "&"],
  },
  {
    id: "ex-lines",
    category: "ex",
    name: "line operations",
    section: "on a range of lines",
    keys: [":d", ":m", ":t", ":>", ":<"],
  },
  {
    id: "ex-normal",
    category: "ex",
    name: "normal over ranges",
    section: "on a range of lines",
    keys: [":norm"],
  },
  {
    id: "ex-global",
    category: "ex",
    name: "global",
    section: "on matching lines",
    keys: [":g", ":v"],
  },
  {
    id: "commenting",
    category: "neovim",
    name: "commenting",
    section: "comments",
    keys: ["gc{motion}", "gcc"],
    neovimOnly: true,
  },
  {
    id: "neovim-mappings",
    category: "neovim",
    name: "neovim mappings",
    section: "mappings",
    keys: ["Q"],
    neovimOnly: true,
  },
  {
    id: "surround",
    category: "plugins",
    name: "surround",
    section: "nvim-surround",
    keys: ["ys{motion}", "yss", "ds", "cs", "visual S"],
    neovimOnly: true,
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
  /** The count is an amount added or subtracted (`5<C-a>`). */
  | "amount"
  /** The count is a size to select, or a multiple of the last one (`3V`). */
  | "size"
  /** The count sets an option for later commands (`5<C-d>` sets 'scroll'). */
  | "option"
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
  /**
   * Only changes the view (`zz`, `<C-e>`). Allowed with its group, but no
   * task asks for it and hints never use it.
   */
  readonly viewOnly?: true;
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
 * the screen, so hints never count `%`. Nor do they count `v`, `V` and
 * `<C-v>`: after any change to a selection, `3V` selects three times as many
 * lines as that change did, so it is no habit to learn. Nor `<C-d>` and
 * `<C-u>`, whose count changes how far every later one scrolls.
 */
export function hintCountLimit(command: NormalCommand): number {
  const info = COMMANDS[command];
  if (
    info.count === "percent" ||
    info.count === "size" ||
    info.count === "option"
  )
    return 0;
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
  "<NL>": {
    group: "basic-movement",
    alias: true,
    count: "repeat",
    countsLines: true,
    rank: 9,
  },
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
  "'": { group: "marks-jumplist", count: "none", rank: 3 },
  "`": { group: "marks-jumplist", count: "none", rank: 3 },
  "g'": { group: "marks-jumplist", alias: true, count: "none", rank: 9 },
  "g`": { group: "marks-jumplist", alias: true, count: "none", rank: 9 },
  m: { group: "marks-jumplist", count: "none", rank: 2 },
  "<C-o>": { group: "marks-jumplist", count: "repeat", rank: 3 },
  "<Tab>": { group: "marks-jumplist", count: "repeat", rank: 3 },
  H: {
    group: "screen-scrolling",
    count: "repeat",
    countsLines: true,
    rank: 3,
  },
  M: { group: "screen-scrolling", count: "none", rank: 3 },
  L: {
    group: "screen-scrolling",
    count: "repeat",
    countsLines: true,
    rank: 3,
  },
  "<C-d>": { group: "screen-scrolling", count: "option", rank: 3 },
  "<C-u>": { group: "screen-scrolling", count: "option", rank: 3 },
  "<C-f>": { group: "screen-scrolling", count: "repeat", rank: 3 },
  "<C-b>": { group: "screen-scrolling", count: "repeat", rank: 3 },
  "<C-e>": {
    group: "screen-scrolling",
    viewOnly: true,
    count: "repeat",
    countsLines: true,
    rank: 4,
  },
  "<C-y>": {
    group: "screen-scrolling",
    viewOnly: true,
    count: "repeat",
    countsLines: true,
    rank: 4,
  },
  zt: { group: "screen-scrolling", viewOnly: true, count: "line", rank: 3 },
  zz: { group: "screen-scrolling", viewOnly: true, count: "line", rank: 3 },
  zb: { group: "screen-scrolling", viewOnly: true, count: "line", rank: 3 },
  "z<CR>": {
    group: "screen-scrolling",
    viewOnly: true,
    count: "line",
    rank: 5,
  },
  "z.": { group: "screen-scrolling", viewOnly: true, count: "line", rank: 5 },
  "z-": { group: "screen-scrolling", viewOnly: true, count: "line", rank: 5 },
  "z+": { group: "screen-scrolling", viewOnly: true, count: "line", rank: 6 },
  "z^": { group: "screen-scrolling", viewOnly: true, count: "line", rank: 6 },
  "/": { group: "search", count: "repeat", rank: 3 },
  "?": { group: "search", count: "repeat", rank: 3 },
  n: { group: "search", count: "repeat", rank: 3 },
  N: { group: "search", count: "repeat", rank: 3 },
  "*": { group: "search", count: "repeat", rank: 3 },
  "#": { group: "search", count: "repeat", rank: 3 },
  // Partial-word versions of `*` and `#`, which hints leave out.
  "g*": { group: "search", alias: true, count: "repeat", rank: 9 },
  "g#": { group: "search", alias: true, count: "repeat", rank: 9 },
  // Clears the search highlight: harmless, so always allowed.
  "<C-l>": { group: null, count: "none", rank: 5 },
  gc: { group: "commenting", count: "repeat", rank: 3 },
  q: { group: "macros", count: "none", rank: 3 },
  "@": { group: "macros", count: "repeat", rank: 3 },
  Q: { group: "neovim-mappings", count: "repeat", rank: 4 },
  '"': { group: "named-registers", count: "none", rank: 2 },
  i: { group: "insert-append", count: "repeat", rank: 2 },
  a: { group: "insert-append", count: "repeat", rank: 2 },
  I: { group: "insert-append", count: "repeat", rank: 2 },
  A: { group: "insert-append", count: "repeat", rank: 2 },
  o: { group: "open-line", count: "repeat", rank: 2 },
  O: { group: "open-line", count: "repeat", rank: 2 },
  u: { group: null, count: "repeat", rank: 1 },
  "<C-r>": { group: null, count: "repeat", rank: 1 },
  d: { group: "delete-operator", count: "repeat", rank: 2 },
  D: { group: "delete-operator", count: "repeat", countsLines: true, rank: 2 },
  c: { group: "change-operator", count: "repeat", rank: 2 },
  C: { group: "change-operator", count: "repeat", countsLines: true, rank: 2 },
  s: { group: "change-operator", count: "repeat", rank: 2 },
  S: { group: "change-operator", count: "repeat", countsLines: true, rank: 2 },
  y: { group: "yank-put", count: "repeat", rank: 2 },
  Y: { group: "yank-put", count: "repeat", countsLines: true, rank: 2 },
  p: { group: "yank-put", count: "repeat", rank: 2 },
  P: { group: "yank-put", count: "repeat", rank: 2 },
  "g~": { group: "case-operators", count: "repeat", rank: 4 },
  gu: { group: "case-operators", count: "repeat", rank: 3 },
  gU: { group: "case-operators", count: "repeat", rank: 3 },
  ">": { group: "indent", count: "repeat", rank: 2 },
  "<": { group: "indent", count: "repeat", rank: 2 },
  x: { group: "single-chars", count: "repeat", rank: 1 },
  X: { group: "single-chars", count: "repeat", rank: 2 },
  r: { group: "single-chars", count: "repeat", rank: 2 },
  "~": { group: "single-chars", count: "repeat", rank: 2 },
  R: { group: "replace-mode", count: "repeat", rank: 3 },
  J: { group: "join", count: "repeat", countsLines: true, rank: 2 },
  gJ: { group: "join", count: "repeat", countsLines: true, rank: 4 },
  "<C-a>": { group: "increment", count: "amount", rank: 2 },
  "<C-x>": { group: "increment", count: "amount", rank: 2 },
  "g<C-a>": { group: "increment", count: "amount", rank: 4 },
  "g<C-x>": { group: "increment", count: "amount", rank: 4 },
  ".": { group: "dot-repeat", count: "repeat", rank: 1 },
  iw: { group: "word-objects", count: "repeat", rank: 2 },
  aw: { group: "word-objects", count: "repeat", rank: 2 },
  iW: { group: "word-objects", count: "repeat", rank: 3 },
  aW: { group: "word-objects", count: "repeat", rank: 3 },
  is: { group: "sentence-objects", count: "repeat", rank: 3 },
  as: { group: "sentence-objects", count: "repeat", rank: 3 },
  ip: { group: "sentence-objects", count: "repeat", rank: 3 },
  ap: { group: "sentence-objects", count: "repeat", rank: 3 },
  'i"': { group: "quote-objects", count: "none", rank: 2 },
  'a"': { group: "quote-objects", count: "none", rank: 2 },
  "i'": { group: "quote-objects", count: "none", rank: 2 },
  "a'": { group: "quote-objects", count: "none", rank: 2 },
  "i`": { group: "quote-objects", count: "none", rank: 3 },
  "a`": { group: "quote-objects", count: "none", rank: 3 },
  "i(": { group: "bracket-objects", count: "repeat", rank: 2 },
  "a(": { group: "bracket-objects", count: "repeat", rank: 2 },
  "i)": { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  "a)": { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  ib: { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  ab: { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  "i[": { group: "bracket-objects", count: "repeat", rank: 2 },
  "a[": { group: "bracket-objects", count: "repeat", rank: 2 },
  "i]": { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  "a]": { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  "i{": { group: "bracket-objects", count: "repeat", rank: 2 },
  "a{": { group: "bracket-objects", count: "repeat", rank: 2 },
  "i}": { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  "a}": { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  iB: { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  aB: { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  "i<": { group: "bracket-objects", count: "repeat", rank: 2 },
  "a<": { group: "bracket-objects", count: "repeat", rank: 2 },
  "i>": { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  "a>": { group: "bracket-objects", alias: true, count: "repeat", rank: 9 },
  it: { group: "tag-objects", count: "repeat", rank: 2 },
  at: { group: "tag-objects", count: "repeat", rank: 2 },
  v: { group: "visual-char", count: "size", rank: 2 },
  V: { group: "visual-line", count: "size", rank: 2 },
  "<C-v>": { group: "visual-block", count: "size", rank: 2 },
  gv: { group: "visual-extras", count: "none", rank: 4 },
  v_o: { group: "visual-extras", count: "none", rank: 2 },
  v_O: { group: "visual-extras", count: "none", rank: 3 },
  v_I: { group: "visual-block", count: "repeat", rank: 2 },
  v_A: { group: "visual-block", count: "repeat", rank: 2 },
  "i_<C-w>": { group: "insert-editing", count: "none", rank: 1 },
  "i_<C-u>": { group: "insert-editing", count: "none", rank: 1 },
  "i_<C-h>": { group: "insert-editing", count: "none", rank: 1 },
  "i_<C-r>": { group: "insert-put", count: "none", rank: 2 },
  // Opening the command line is always allowed. What is typed on it is
  // checked by the commands it runs.
  ":": { group: null, count: "repeat", countsLines: true, rank: 2 },
  "&": { group: "substitute", count: "repeat", countsLines: true, rank: 2 },
  ":s": { group: "substitute", count: "none", rank: 2 },
  ":d": { group: "ex-lines", count: "none", rank: 2 },
  ":m": { group: "ex-lines", count: "none", rank: 2 },
  ":t": { group: "ex-lines", count: "none", rank: 2 },
  ":>": { group: "ex-lines", count: "none", rank: 2 },
  ":<": { group: "ex-lines", count: "none", rank: 2 },
  ":g": { group: "ex-global", count: "none", rank: 3 },
  ":v": { group: "ex-global", count: "none", rank: 3 },
  ":norm": { group: "ex-normal", count: "none", rank: 3 },
  ys: { group: "surround", count: "repeat", rank: 2 },
  ds: { group: "surround", count: "repeat", rank: 2 },
  cs: { group: "surround", count: "repeat", rank: 2 },
  v_S: { group: "surround", count: "repeat", rank: 2 },
};

/** True for a command hints may use: no alias, and not only the view. */
export function hintable(command: NormalCommand): boolean {
  const info = COMMANDS[command];
  return info.alias !== true && info.viewOnly !== true;
}

/**
 * The selected groups the flavor has: Vim has none of Neovim's default
 * mappings, nor its plugins.
 */
export function flavorGroups(
  groups: readonly GroupId[],
  flavor: Flavor,
): GroupId[] {
  return groups.filter((g) => flavor === "neovim" || !group(g).neovimOnly);
}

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

/** Groups tasks can practice: every group in the catalog so far. */
export const PRACTICE_GROUPS: readonly SkillGroup[] = GROUPS;

/**
 * The groups of a category that tasks can practice today, in the flavor:
 * Vim has none of Neovim's default mappings, nor its plugins.
 */
export function practiceGroups(
  category: CategoryId,
  flavor: Flavor = "neovim",
): readonly SkillGroup[] {
  return PRACTICE_GROUPS.filter(
    (g) => g.category === category && (flavor === "neovim" || !g.neovimOnly),
  );
}

/** The categories with groups to practice in the flavor. */
export function practiceCategories(flavor: Flavor): readonly Category[] {
  return CATEGORIES.filter((c) => practiceGroups(c.id, flavor).length > 0);
}

/** The selection a first-time visitor starts with. */
export const DEFAULT_GROUPS: readonly GroupId[] = [
  "basic-movement",
  "word-motions",
];
