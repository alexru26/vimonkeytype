/**
 * The commands the engine knows and how their keys parse: a count, then a
 * command with its character argument, and for an operator its motion, text
 * object or line.
 */
import { isPrintable, parseKeys, type Key } from "./keys";
import { isRegisterChar } from "./registers";
import { Z_COMMANDS } from "./screen";
import type { Flavor } from "./state";

/** Commands that move the cursor, alone or as an operator's region. */
export const MOTIONS = [
  "h",
  "j",
  "k",
  "l",
  "<NL>",
  "<BS>",
  "<C-h>",
  " ",
  "+",
  "-",
  "<CR>",
  "w",
  "b",
  "e",
  "ge",
  "W",
  "B",
  "E",
  "gE",
  "0",
  "^",
  "$",
  "g_",
  "f",
  "F",
  "t",
  "T",
  ";",
  ",",
  "gg",
  "G",
  "(",
  ")",
  "{",
  "}",
  "%",
  "'",
  "`",
  "g'",
  "g`",
  "H",
  "M",
  "L",
  "/",
  "?",
  "n",
  "N",
  "*",
  "#",
  "g*",
  "g#",
] as const;

/** Operators, which take a motion, a text object or themselves (`dd`). */
export const OPERATORS = [
  "d",
  "c",
  "y",
  "g~",
  "gu",
  "gU",
  ">",
  "<",
  "gc",
] as const;

/** Text objects, typed after an operator. */
export const TEXT_OBJECTS = [
  "iw",
  "aw",
  "iW",
  "aW",
  "is",
  "as",
  "ip",
  "ap",
  "i(",
  "a(",
  "i)",
  "a)",
  "ib",
  "ab",
  "i[",
  "a[",
  "i]",
  "a]",
  "i{",
  "a{",
  "i}",
  "a}",
  "iB",
  "aB",
  "i<",
  "a<",
  "i>",
  "a>",
  "it",
  "at",
  'i"',
  'a"',
  "i'",
  "a'",
  "i`",
  "a`",
] as const;

/** Commands that scroll the window, in normal and Visual mode. */
export const SCROLL_COMMANDS = [
  "<C-e>",
  "<C-y>",
  "<C-d>",
  "<C-u>",
  "<C-f>",
  "<C-b>",
  ...Z_COMMANDS,
] as const;

export type ScrollCommand = (typeof SCROLL_COMMANDS)[number];

export const SCROLL_SET: ReadonlySet<string> = new Set<string>(SCROLL_COMMANDS);

/**
 * `z` commands that scroll sideways, which do nothing while lines wrap, as
 * they do in the window here.
 */
const SIDEWAYS_Z = new Set<string>([
  "h",
  "l",
  "H",
  "L",
  "s",
  "e",
  "<Left>",
  "<Right>",
]);

/** The commands that start a selection, or change its kind. */
export const VISUAL_MODES = ["v", "V", "<C-v>"] as const;

/** Insert-mode keys that a skill group can block, written `i_<key>`. */
export const INSERT_KEYS = [
  "i_<C-w>",
  "i_<C-u>",
  "i_<C-h>",
  "i_<C-r>",
] as const;

/**
 * Keys that mean something else with a selection than without one, written
 * `v_<key>` as in Neovim's help: the other end (`o`, `O`) and inserting
 * before or after a block (`I`, `A`).
 */
export const VISUAL_KEYS = ["v_o", "v_O", "v_I", "v_A"] as const;

/**
 * Ex commands, written `:<name>` with the shortest name in use. Typed on the
 * command line that `:` opens, so a filter sees them once it is entered.
 */
export const EX_PARTS = [
  ":s",
  ":d",
  ":m",
  ":t",
  ":>",
  ":<",
  ":g",
  ":v",
  ":norm",
] as const;

/**
 * The commands nvim-surround maps, once it is installed: around a motion,
 * deleting and changing what is around the cursor, and around a selection.
 */
export const SURROUND_COMMANDS = ["ys", "ds", "cs", "v_S"] as const;

/**
 * The key `.` repeats a surround with, which cannot be typed: `g@`, with the
 * function set by the surround.
 */
export const SURROUND_REPEAT: Key = "<Plug>(surround)";

/**
 * Every command the engine knows, by the keys that run it: normal-mode
 * commands, text objects, the insert-mode and Visual mode keys skills cover,
 * ex commands and surrounds.
 */
export const NORMAL_COMMANDS = [
  ...MOTIONS,
  "i",
  "a",
  "I",
  "A",
  "o",
  "O",
  "u",
  "<C-r>",
  ...OPERATORS,
  "x",
  "X",
  "D",
  "C",
  "s",
  "S",
  "Y",
  "r",
  "~",
  "J",
  "gJ",
  "p",
  "P",
  "R",
  ".",
  "<C-a>",
  "<C-x>",
  "g<C-a>",
  "g<C-x>",
  "m",
  "<C-o>",
  "<Tab>",
  "<C-l>",
  "q",
  "@",
  "Q",
  ":",
  "&",
  // A register named before a command (`"a`), as skills see it.
  '"',
  ...SCROLL_COMMANDS,
  ...VISUAL_MODES,
  "gv",
  ...TEXT_OBJECTS,
  ...INSERT_KEYS,
  ...VISUAL_KEYS,
  ...EX_PARTS,
  ...SURROUND_COMMANDS,
] as const;

export type NormalCommand = (typeof NORMAL_COMMANDS)[number];
export type MotionCommand = (typeof MOTIONS)[number];
export type Operator = (typeof OPERATORS)[number];
export type TextObject = (typeof TEXT_OBJECTS)[number];

export const MOTION_SET: ReadonlySet<string> = new Set<string>(MOTIONS);
const OPERATOR_SET = new Set<string>(OPERATORS);
export const TEXT_OBJECT_SET: ReadonlySet<string> = new Set<string>(
  TEXT_OBJECTS,
);
const G_COMMANDS = new Set<string>(
  NORMAL_COMMANDS.filter((c) => c.startsWith("g") && c.length > 1),
);
/** `g` commands that only work on a selection. */
const VISUAL_G_COMMANDS = new Set<string>(["g<C-a>", "g<C-x>"]);
const SINGLE_KEY = new Set<string>(
  NORMAL_COMMANDS.filter(
    (c) =>
      !G_COMMANDS.has(c) &&
      !TEXT_OBJECT_SET.has(c) &&
      !c.startsWith("i_") &&
      !c.startsWith("v_") &&
      c !== '"' &&
      (c.length === 1 || c.startsWith("<")),
  ),
);
const CHAR_ARG = new Set<string>(["f", "F", "t", "T", "r", "m", "'", "`", "@"]);
/** Commands that take a character but cancel a pending operator. */
const NO_OPERATOR = new Set<string>(["r", "m", "q", "@", "Q"]);

/** What the parser needs to know about the editor. */
export interface ParseContext {
  /**
   * Keys are being recorded, or a register run: `q` takes no register name
   * then (Neovim's `normal_cmd_needs_more_chars`).
   */
  readonly bareQ?: boolean;
  /** Vim has no `gc`, which Neovim maps by default. Neovim when unset. */
  readonly flavor?: Flavor;
  /** nvim-surround is installed. */
  readonly surround?: boolean;
}
/** `g` commands that take a character: the marks `g'` and `` g` ``. */
const G_CHAR_ARG = new Set<string>(["g'", "g`"]);

/** The motion, text object or line (`dd`) an operator works on. */
export interface ParsedMotion {
  /** The count typed between the operator and the motion, 0 for none. */
  count0: number;
  /**
   * A motion, a text object, "line" for a doubled operator, or "gc" for
   * Neovim's text object of the commented lines around the cursor.
   */
  command: MotionCommand | TextObject | "line" | "gc";
  /** The character argument of `f`, `F`, `t`, `T` and the mark jumps. */
  char?: string;
  /** What was typed on the command line after `/` or `?`. */
  text?: string;
  /** `V` was typed before the motion, which makes it linewise. */
  linewise?: true;
}

/** A fully typed normal-mode command. */
export interface ParsedCommand {
  /** The count typed before the command, 0 when there was none. */
  count0: number;
  /** The register named with `"` before the command. */
  register?: string;
  command: NormalCommand;
  /** The character argument of `f`, `F`, `t`, `T`, `r`, `m` and marks. */
  char?: string;
  /** For an operator, what it works on. */
  motion?: ParsedMotion;
  /** What was typed on the command line after `/` or `?`. */
  text?: string;
  /** For `ys`, how many times it adds the delimiters. */
  times?: number;
  /** For `ys`, `.` repeats the last surround. */
  repeat?: true;
}

export type ParseResult =
  /** More keys are needed. `operator` is set once an operator is typed. */
  | { status: "incomplete"; operator: boolean }
  /**
   * Not a command. `setCurswant` is set for an operator with an unknown
   * text object, which Neovim still treats as a cursor move.
   */
  | {
      status: "invalid";
      setCurswant?: true;
      quiet?: true;
      /** The `ys` that failed, for the count it was typed with. */
      surround?: number;
    }
  | { status: "complete"; parsed: ParsedCommand };

export const MAX_COUNT = 99_999_999;

/** The character a key stands for as an argument, or null for keys like `<Up>`. */
export function keyChar(key: Key): string | null {
  if (key === "<Tab>") return "\t";
  if (key === "<CR>") return "\r";
  if (key === "<NL>") return "\n";
  if (key === "<Esc>" || key === "<BS>") return null;
  const ctrl = /^<C-(.)>$/.exec(key);
  if (ctrl?.[1] !== undefined) {
    const code = ctrl[1].toUpperCase().charCodeAt(0);
    return code >= 0x40 && code <= 0x5f
      ? String.fromCharCode(code - 0x40)
      : null;
  }
  if (key.startsWith("<") && key.length > 1) return null;
  return key;
}

/** The key that types `char`, the reverse of `keyChar`. */
export function charKey(char: string): Key {
  if (char === "\t") return "<Tab>";
  if (char === "\r") return "<CR>";
  if (char === "\n") return "<NL>";
  const code = char.charCodeAt(0);
  if (char.length === 1 && code < 0x20)
    return `<C-${String.fromCharCode(code + 0x60)}>`;
  return char;
}

/** Reads a count at `start`: its value, and where it ends. */
export function readCount(
  keys: readonly Key[],
  start: number,
): { count: number; next: number } {
  let i = start;
  let count = 0;
  let hasCount = false;
  for (; i < keys.length; i++) {
    const key = keys[i] ?? "";
    if (!/^[0-9]$/.test(key) || (key === "0" && !hasCount)) break;
    count = Math.min(count * 10 + Number(key), MAX_COUNT);
    hasCount = true;
  }
  return { count, next: i };
}

/**
 * Reads the counts and `"x` register names before a command. Counts on both
 * sides of a register name multiply, as in Neovim's `normal_cmd`.
 */
export function readPrefix(
  keys: readonly Key[],
):
  | { count: number; register?: string; next: number }
  | "incomplete"
  | "invalid" {
  let { count, next } = readCount(keys, 0);
  let register: string | undefined;
  while (keys[next] === '"') {
    const name = keys[next + 1];
    if (name === undefined) return "incomplete";
    if (!isRegisterChar(name)) return "invalid";
    register = name;
    const more = readCount(keys, next + 2);
    next = more.next;
    if (more.count > 0)
      count = count > 0 ? Math.min(count * more.count, MAX_COUNT) : more.count;
  }
  return register === undefined ? { count, next } : { count, register, next };
}

type ReadResult =
  | { command: NormalCommand; char?: string; next: number }
  | "incomplete"
  | "invalid"
  /** A command that does nothing here, without a beep (`zh`). */
  | "quiet";

/** Reads the character argument of `command` at `i`. */
function readChar(
  keys: readonly Key[],
  command: string,
  i: number,
): ReadResult {
  const key = keys[i];
  if (key === undefined) return "incomplete";
  const char = keyChar(key);
  return char === null
    ? "invalid"
    : { command: command as NormalCommand, char, next: i + 1 };
}

/** Reads one command name, with its character argument if it takes one. */
function readCommand(
  keys: readonly Key[],
  i: number,
  context: ParseContext = {},
): ReadResult {
  const first = keys[i];
  if (first === undefined) return "incomplete";
  if (first === "q")
    return context.bareQ
      ? { command: "q", next: i + 1 }
      : readChar(keys, "q", i + 1);
  const second = keys[i + 1];
  if (context.surround && second === "s" && /^[ydc]$/.test(first))
    return { command: `${first}s` as NormalCommand, next: i + 2 };
  if (first === "g") {
    if (second === undefined) return "incomplete";
    const command = `g${second}`;
    if (G_CHAR_ARG.has(command)) return readChar(keys, command, i + 2);
    if (command === "gc" && context.flavor === "vim") return "invalid";
    return G_COMMANDS.has(command) && !VISUAL_G_COMMANDS.has(command)
      ? { command: command as NormalCommand, next: i + 2 }
      : "invalid";
  }
  if (CHAR_ARG.has(first)) return readChar(keys, first, i + 1);
  if (first === "z") {
    if (second === undefined) return "incomplete";
    const command = second === "<NL>" ? "z<CR>" : `z${second}`;
    if (SCROLL_SET.has(command))
      return { command: command as NormalCommand, next: i + 2 };
    return SIDEWAYS_Z.has(second) ? "quiet" : "invalid";
  }
  return SINGLE_KEY.has(first)
    ? { command: first as NormalCommand, next: i + 1 }
    : "invalid";
}

/** True when `keys` from `i` repeat operator `op` (`dd`, `guu`, `gugu`). */
function doubled(
  keys: readonly Key[],
  i: number,
  op: Operator,
): boolean | "incomplete" {
  const k = keys[i];
  if (op.length === 1) return k === op;
  const last = op.charAt(1);
  // Neovim maps `gcc`, but `gcgc` is `gc` on the `gc` text object.
  if (op === "gc") return k === last;
  if (k === last) return true;
  if (k !== "g") return false;
  const next = keys[i + 1];
  if (next === undefined) return "incomplete";
  return next === last;
}

/**
 * The count left for the motion of `ys`, whose mapping types a `<Del>` for
 * every digit of its own count but, for a power of ten, the first.
 */
function leftoverCount(count0: number): number {
  return /^10*$/.test(String(count0)) ? 1 : 0;
}

/** Parses the keys of a normal-mode command typed so far. */
export function parseNormal(
  keys: readonly Key[],
  context: ParseContext = {},
): ParseResult {
  const prefix = readPrefix(keys);
  if (prefix === "incomplete") return { status: "incomplete", operator: false };
  if (prefix === "invalid") return { status: "invalid" };
  const { count: count0, next } = prefix;
  const repeat = keys[next] === SURROUND_REPEAT;
  const first = repeat
    ? ({ command: "ys", next: next + 1 } as const)
    : readCommand(keys, next, context);
  if (first === "incomplete") return { status: "incomplete", operator: false };
  if (first === "invalid") return { status: "invalid" };
  if (first === "quiet") return { status: "invalid", quiet: true };
  const base: ParsedCommand = {
    count0,
    command: first.command,
    ...(prefix.register !== undefined && { register: prefix.register }),
  };
  if (first.command === "ys") {
    if (repeat) base.repeat = true;
    else {
      base.times = Math.max(count0, 1);
      base.count0 = leftoverCount(count0);
    }
    const result = parseOperand(keys, first.next, base, context);
    return result.status === "invalid" && base.times !== undefined
      ? { ...result, surround: base.times }
      : result;
  }
  if (!OPERATOR_SET.has(first.command)) {
    return {
      status: "complete",
      parsed: first.char === undefined ? base : { ...base, char: first.char },
    };
  }
  return parseOperand(keys, first.next, base, context);
}

/** Parses the motion, text object or line of the operator in `base`. */
function parseOperand(
  keys: readonly Key[],
  start: number,
  base: ParsedCommand,
  context: ParseContext,
): ParseResult {
  const op = base.command as Operator | "ys";
  const inner = readCount(keys, start);
  const i = inner.next;
  const k = keys[i];
  const pending = { status: "incomplete", operator: true } as const;
  if (k === undefined) return pending;
  const complete = (motion: ParsedMotion): ParseResult => ({
    status: "complete",
    parsed: { ...base, motion },
  });
  if (k === "i" || k === "a") {
    const kind = keys[i + 1];
    if (kind === undefined) return pending;
    const command = k + kind;
    if (TEXT_OBJECT_SET.has(command))
      return complete({ count0: inner.count, command: command as TextObject });
    return isPrintable(kind)
      ? { status: "invalid", setCurswant: true }
      : { status: "invalid" };
  }
  if (k === "g" && keys[i + 1] === "c" && context.flavor !== "vim")
    return complete({ count0: inner.count, command: "gc" });
  if (op === "ys") {
    // The mapping of `yss` is `ysVg_`, which `.` types again.
    const forced = base.repeat ? k === "V" : k === "s" && inner.count === 0;
    if (forced && base.repeat && keys.length < i + 3) return pending;
    if (forced)
      return complete({ count0: inner.count, command: "g_", linewise: true });
    if (k === "s") return { status: "invalid" };
  }
  // `gc3c` is no `gcc`, which Neovim maps only typed in a row.
  const line =
    op === "ys" || (op === "gc" && inner.count > 0)
      ? false
      : doubled(keys, i, op);
  if (line === "incomplete") return pending;
  if (line) return complete({ count0: inner.count, command: "line" });
  // `r`, `m`, `q` and `@` take their character only without an operator
  // (Neovim's `NV_NCH_NOP`), so after one they cancel at once, as `Q` does.
  if (NO_OPERATOR.has(k)) return { status: "invalid" };
  const motion = readCommand(keys, i);
  if (motion === "incomplete") return pending;
  if (
    motion === "invalid" ||
    motion === "quiet" ||
    !MOTION_SET.has(motion.command)
  )
    return { status: "invalid" };
  const parsed: ParsedMotion = {
    count0: inner.count,
    command: motion.command as MotionCommand,
  };
  return complete(
    motion.char === undefined ? parsed : { ...parsed, char: motion.char },
  );
}

export function countKeys(count: number): Key[] {
  return count > 0 ? Array.from(String(count)) : [];
}

/** The keys of one command name, such as `["g", "~"]` or `["<C-a>"]`. */
export function nameKeys(command: string): Key[] {
  return parseKeys(command);
}

/** The keys that type `parsed`, in canonical form (`guu`, not `gugu`). */
export function commandKeys(parsed: ParsedCommand): Key[] {
  const keys = [
    ...(parsed.register !== undefined ? ['"', parsed.register] : []),
    ...countKeys(parsed.count0),
    ...nameKeys(parsed.command),
  ];
  if (parsed.char !== undefined) keys.push(charKey(parsed.char));
  if (parsed.text !== undefined) keys.push(...cmdlineKeys(parsed.text));
  const motion = parsed.motion;
  if (motion) {
    keys.push(...countKeys(motion.count0));
    if (motion.command === "line") {
      keys.push(
        parsed.command.length === 1 ? parsed.command : parsed.command.charAt(1),
      );
    } else {
      keys.push(...(motion.linewise ? ["s"] : motionKeys(motion)));
    }
  }
  return keys;
}

/** The keys that type a motion or text object, without its count. */
export function motionKeys(motion: ParsedMotion): Key[] {
  return [
    ...nameKeys(motion.command),
    ...(motion.char !== undefined ? [charKey(motion.char)] : []),
    ...(motion.text !== undefined ? cmdlineKeys(motion.text) : []),
  ];
}

/**
 * The keys that type `text` on the command line and enter it. Like
 * Neovim's `AppendToRedobuffLit`, a character the line acts on (`<C-w>`)
 * is escaped with `<C-v>`.
 */
export function cmdlineKeys(text: string): Key[] {
  const keys: Key[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\t") keys.push("<Tab>");
    else if (code < 0x20 || code === 0x7f) keys.push("<C-v>", ch);
    else keys.push(ch);
  }
  keys.push("<CR>");
  return keys;
}

/** True for `/` and `?`, which open the command line for a pattern. */
export function isSearchCommand(command: string): command is "/" | "?" {
  return command === "/" || command === "?";
}

/** The commands a filter checks for `parsed`: the command and its motion. */
export function commandParts(parsed: ParsedCommand): NormalCommand[] {
  const parts: NormalCommand[] = [parsed.command];
  if (parsed.register !== undefined) parts.push('"');
  // The `s` of `yss` is no motion of its own.
  const motion = parsed.motion?.linewise ? "line" : parsed.motion?.command;
  if (motion !== undefined && motion !== "line") parts.push(motion);
  return parts;
}

/** What a key or pair of keys does to a selection, by the command typed. */
const VISUAL_OPERATIONS = {
  d: "d",
  x: "x",
  X: "X",
  D: "D",
  c: "c",
  s: "s",
  C: "C",
  S: "S",
  R: "S",
  y: "y",
  Y: "Y",
  ">": ">",
  "<": "<",
  "g~": "g~",
  "~": "~",
  gu: "gu",
  u: "gu",
  gU: "gU",
  U: "gU",
  J: "J",
  gJ: "gJ",
  r: "r",
  p: "p",
  P: "P",
  I: "v_I",
  A: "v_A",
  "<C-a>": "<C-a>",
  "<C-x>": "<C-x>",
  "g<C-a>": "g<C-a>",
  "g<C-x>": "g<C-x>",
  gc: "gc",
} as const satisfies Record<string, NormalCommand>;

/** Commands that change the selection without moving as a motion does. */
const VISUAL_CHANGES = {
  v: "v",
  V: "V",
  "<C-v>": "<C-v>",
  gv: "gv",
  o: "v_o",
  O: "v_O",
} as const satisfies Record<string, NormalCommand>;

export type VisualOperation = keyof typeof VISUAL_OPERATIONS;
export type VisualChange = keyof typeof VISUAL_CHANGES;

/** A command typed in Visual mode, named by its keys (`u` for lowercase). */
export type VisualCommand =
  | MotionCommand
  | TextObject
  | VisualOperation
  | VisualChange
  | ScrollCommand
  | "m"
  | "q"
  | "@"
  | "Q"
  | ":"
  | "v_S"
  | "<Esc>";

export function isVisualOperation(
  command: VisualCommand,
): command is VisualOperation {
  return Object.hasOwn(VISUAL_OPERATIONS, command);
}

/** A fully typed Visual mode command. */
export interface ParsedVisual {
  /** The count typed before the command, 0 when there was none. */
  count0: number;
  /** The register named with `"` before the command. */
  register?: string;
  command: VisualCommand;
  /** The character argument of `f`, `F`, `t`, `T` and `r`. */
  char?: string;
  /** What was typed on the command line after `/` or `?`. */
  text?: string;
}

export type VisualParseResult =
  | { status: "incomplete" }
  /**
   * Not a command. `setCurswant` is set for an unknown text object, which
   * Neovim still treats as a cursor move.
   */
  | { status: "invalid"; setCurswant?: true; quiet?: true }
  | { status: "complete"; parsed: ParsedVisual };

/** Parses the keys of a Visual mode command typed so far. */
export function parseVisual(
  keys: readonly Key[],
  context: ParseContext = {},
): VisualParseResult {
  const prefix = readPrefix(keys);
  if (prefix === "incomplete") return { status: "incomplete" };
  if (prefix === "invalid") return { status: "invalid" };
  const { count: count0, next: i, register } = prefix;
  const first = keys[i];
  const second = keys[i + 1];
  if (first === undefined) return { status: "incomplete" };
  const complete = (command: string, char?: string): VisualParseResult => ({
    status: "complete",
    parsed: {
      count0,
      command: command as VisualCommand,
      ...(register !== undefined && { register }),
      ...(char !== undefined && { char }),
    },
  });
  if (first === "<Esc>" || first === ":") return complete(first);
  if (first === "q" || first === "Q") {
    const read = readCommand(keys, i, context);
    if (read === "incomplete") return { status: "incomplete" };
    if (typeof read === "string") return { status: "invalid" };
    return complete(read.command, read.char);
  }
  // `<C-l>` redraws, and Neovim maps it only in normal mode.
  if (first === "<C-l>") return { status: "invalid", quiet: true };
  if (first === "g" && G_CHAR_ARG.has(`g${second}`)) {
    const read = readChar(keys, `g${second}`, i + 2);
    if (read === "incomplete") return { status: "incomplete" };
    if (typeof read === "string") return { status: "invalid" };
    return complete(read.command, read.char);
  }
  if (first === "z") {
    const read = readCommand(keys, i);
    if (read === "incomplete") return { status: "incomplete" };
    if (read === "invalid") return { status: "invalid" };
    if (read === "quiet") return { status: "invalid", quiet: true };
    return complete(read.command);
  }
  if (first === "i" || first === "a" || first === "g") {
    if (second === undefined) return { status: "incomplete" };
    const command = first + second;
    if (command === "gc" && context.flavor === "vim")
      return { status: "invalid" };
    if (
      TEXT_OBJECT_SET.has(command) ||
      MOTION_SET.has(command) ||
      Object.hasOwn(VISUAL_OPERATIONS, command) ||
      Object.hasOwn(VISUAL_CHANGES, command)
    )
      return complete(command);
    return first !== "g" && isPrintable(second)
      ? { status: "invalid", setCurswant: true }
      : { status: "invalid" };
  }
  if (CHAR_ARG.has(first)) {
    if (second === undefined) return { status: "incomplete" };
    const char = keyChar(second);
    return char === null ? { status: "invalid" } : complete(first, char);
  }
  if (first === "S" && context.surround) return complete("v_S");
  return MOTION_SET.has(first) ||
    SCROLL_SET.has(first) ||
    Object.hasOwn(VISUAL_OPERATIONS, first) ||
    Object.hasOwn(VISUAL_CHANGES, first)
    ? complete(first)
    : { status: "invalid" };
}

/**
 * The command a filter checks for `parsed`, or null for `<Esc>`, which is
 * always allowed. Keys that run another command on a selection count as that
 * command: `u` is `gu`.
 */
export function visualPart(parsed: ParsedVisual): NormalCommand | null {
  const { command } = parsed;
  if (command === "<Esc>") return null;
  if (isVisualOperation(command)) return VISUAL_OPERATIONS[command];
  if (Object.hasOwn(VISUAL_CHANGES, command))
    return VISUAL_CHANGES[command as VisualChange];
  return command as NormalCommand;
}

/** Decides whether a complete command may run. */
export type CommandFilter = (command: NormalCommand) => boolean;
