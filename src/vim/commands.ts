/**
 * The commands the engine knows and how their keys parse: a count, then a
 * command with its character argument, and for an operator its motion, text
 * object or line.
 */
import { isPrintable, type Key } from "./keys";
import { isRegisterChar } from "./registers";

/** Commands that move the cursor, alone or as an operator's region. */
export const MOTIONS = [
  "h",
  "j",
  "k",
  "l",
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
] as const;

/** Operators, which take a motion, a text object or themselves (`dd`). */
export const OPERATORS = ["d", "c", "y", "g~", "gu", "gU", ">", "<"] as const;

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

/** The commands that start a selection, or change its kind. */
export const VISUAL_MODES = ["v", "V", "<C-v>"] as const;

/** Insert-mode keys that a skill group can block, written `i_<key>`. */
export const INSERT_KEYS = ["i_<C-w>", "i_<C-u>", "i_<C-h>"] as const;

/**
 * Keys that mean something else with a selection than without one, written
 * `v_<key>` as in Neovim's help: the other end (`o`, `O`) and inserting
 * before or after a block (`I`, `A`).
 */
export const VISUAL_KEYS = ["v_o", "v_O", "v_I", "v_A"] as const;

/**
 * Every command the engine knows, by the keys that run it: normal-mode
 * commands, text objects, and the insert-mode and Visual mode keys skills
 * cover.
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
  ...VISUAL_MODES,
  "gv",
  ...TEXT_OBJECTS,
  ...INSERT_KEYS,
  ...VISUAL_KEYS,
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
      (c.length === 1 || c.startsWith("<")),
  ),
);
const CHAR_ARG = new Set<string>(["f", "F", "t", "T", "r"]);

/** The motion, text object or line (`dd`) an operator works on. */
export interface ParsedMotion {
  /** The count typed between the operator and the motion, 0 for none. */
  count0: number;
  /** A motion, a text object, or "line" for a doubled operator. */
  command: MotionCommand | TextObject | "line";
  /** The character argument of `f`, `F`, `t` and `T`. */
  char?: string;
}

/** A fully typed normal-mode command. */
export interface ParsedCommand {
  /** The count typed before the command, 0 when there was none. */
  count0: number;
  /** The register named with `"` before the command. */
  register?: string;
  command: NormalCommand;
  /** The character argument of `f`, `F`, `t`, `T` and `r`. */
  char?: string;
  /** For an operator, what it works on. */
  motion?: ParsedMotion;
}

export type ParseResult =
  /** More keys are needed. `operator` is set once an operator is typed. */
  | { status: "incomplete"; operator: boolean }
  /**
   * Not a command. `setCurswant` is set for an operator with an unknown
   * text object, which Neovim still treats as a cursor move.
   */
  | { status: "invalid"; setCurswant?: true }
  | { status: "complete"; parsed: ParsedCommand };

export const MAX_COUNT = 99_999_999;

/** The character a key stands for as an argument, or null for keys like `<Up>`. */
function keyChar(key: Key): string | null {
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

function readCount(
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
function readPrefix(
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
  | "invalid";

/** Reads one command name, with its character argument if it takes one. */
function readCommand(keys: readonly Key[], i: number): ReadResult {
  const first = keys[i];
  if (first === undefined) return "incomplete";
  const second = keys[i + 1];
  if (first === "g") {
    if (second === undefined) return "incomplete";
    const command = `g${second}`;
    return G_COMMANDS.has(command) && !VISUAL_G_COMMANDS.has(command)
      ? { command: command as NormalCommand, next: i + 2 }
      : "invalid";
  }
  if (CHAR_ARG.has(first)) {
    if (second === undefined) return "incomplete";
    const char = keyChar(second);
    return char === null
      ? "invalid"
      : { command: first as NormalCommand, char, next: i + 2 };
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
  if (k === last) return true;
  if (k !== "g") return false;
  const next = keys[i + 1];
  if (next === undefined) return "incomplete";
  return next === last;
}

/** Parses the keys of a normal-mode command typed so far. */
export function parseNormal(keys: readonly Key[]): ParseResult {
  const prefix = readPrefix(keys);
  if (prefix === "incomplete") return { status: "incomplete", operator: false };
  if (prefix === "invalid") return { status: "invalid" };
  const { count: count0, next } = prefix;
  const first = readCommand(keys, next);
  if (first === "incomplete") return { status: "incomplete", operator: false };
  if (first === "invalid") return { status: "invalid" };
  const base: ParsedCommand = {
    count0,
    command: first.command,
    ...(prefix.register !== undefined && { register: prefix.register }),
  };
  if (!OPERATOR_SET.has(first.command)) {
    return {
      status: "complete",
      parsed: first.char === undefined ? base : { ...base, char: first.char },
    };
  }
  const op = first.command as Operator;
  const inner = readCount(keys, first.next);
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
  const line = doubled(keys, i, op);
  if (line === "incomplete") return pending;
  if (line) return complete({ count0: inner.count, command: "line" });
  // `r` takes its character only without an operator (Neovim's
  // `NV_NCH_NOP`), so after one it cancels at once.
  if (k === "r") return { status: "invalid" };
  const motion = readCommand(keys, i);
  if (motion === "incomplete") return pending;
  if (motion === "invalid" || !MOTION_SET.has(motion.command))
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
  return command.startsWith("<") ? [command] : Array.from(command);
}

/** The keys that type `parsed`, in canonical form (`guu`, not `gugu`). */
export function commandKeys(parsed: ParsedCommand): Key[] {
  const keys = [
    ...(parsed.register !== undefined ? ['"', parsed.register] : []),
    ...countKeys(parsed.count0),
    ...nameKeys(parsed.command),
  ];
  if (parsed.char !== undefined) keys.push(charKey(parsed.char));
  const motion = parsed.motion;
  if (motion) {
    keys.push(...countKeys(motion.count0));
    if (motion.command === "line") {
      keys.push(
        parsed.command.length === 1 ? parsed.command : parsed.command.charAt(1),
      );
    } else {
      keys.push(...nameKeys(motion.command));
      if (motion.char !== undefined) keys.push(charKey(motion.char));
    }
  }
  return keys;
}

/** The commands a filter checks for `parsed`: the command and its motion. */
export function commandParts(parsed: ParsedCommand): NormalCommand[] {
  const parts: NormalCommand[] = [parsed.command];
  const motion = parsed.motion?.command;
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
  MotionCommand | TextObject | VisualOperation | VisualChange | "<Esc>";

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
}

export type VisualParseResult =
  | { status: "incomplete" }
  /**
   * Not a command. `setCurswant` is set for an unknown text object, which
   * Neovim still treats as a cursor move.
   */
  | { status: "invalid"; setCurswant?: true }
  | { status: "complete"; parsed: ParsedVisual };

/** Parses the keys of a Visual mode command typed so far. */
export function parseVisual(keys: readonly Key[]): VisualParseResult {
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
  if (first === "<Esc>") return complete(first);
  if (first === "i" || first === "a" || first === "g") {
    if (second === undefined) return { status: "incomplete" };
    const command = first + second;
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
  return MOTION_SET.has(first) ||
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
  return command as MotionCommand | TextObject;
}

/** Decides whether a complete command may run. */
export type CommandFilter = (command: NormalCommand) => boolean;
