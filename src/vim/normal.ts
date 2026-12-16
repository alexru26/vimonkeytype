/**
 * Normal mode: parsing a command (count, operator, motion, argument) and
 * running it. Each command follows its `nv_*` function in Neovim's
 * `normal.c`, and operators follow `do_pending_operator` in `ops.c`.
 */
import { MAXCOL, type Editor } from "./editor";
import { insertKey, startInsert } from "./insert";
import { isPrintable, type Key } from "./keys";
import {
  bckWord,
  bckendWord,
  endWord,
  findPar,
  findSent,
  fwdWord,
  matchPair,
  matchTokenEnd,
  percentLine,
  searchChar,
  type LastFind,
  type Pos,
} from "./motions";
import {
  addSub,
  doJoin,
  doPendingOperator,
  doPut,
  newOpArg,
  replaceChars,
  swapChars,
  type OpArg,
  type Operator,
} from "./operators";
import { selectObject } from "./textobjects";
import { isWhite, lastCol, nextCol, prevCol } from "./text";
import { redo, undo } from "./undo";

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

/** Insert-mode keys that a skill group can block, written `i_<key>`. */
export const INSERT_KEYS = ["i_<C-w>", "i_<C-u>", "i_<C-h>"] as const;

/**
 * Every command the engine knows, by the keys that run it: normal-mode
 * commands, text objects and the insert-mode keys skills cover.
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
  ...TEXT_OBJECTS,
  ...INSERT_KEYS,
] as const;

export type NormalCommand = (typeof NORMAL_COMMANDS)[number];
export type MotionCommand = (typeof MOTIONS)[number];
export type TextObject = (typeof TEXT_OBJECTS)[number];

const MOTION_SET = new Set<string>(MOTIONS);
const OPERATOR_SET = new Set<string>(OPERATORS);
const TEXT_OBJECT_SET = new Set<string>(TEXT_OBJECTS);
const G_COMMANDS = new Set<string>(
  NORMAL_COMMANDS.filter((c) => c.length === 2 && c.startsWith("g")),
);
const SINGLE_KEY = new Set<string>(
  NORMAL_COMMANDS.filter(
    (c) =>
      !G_COMMANDS.has(c) &&
      !TEXT_OBJECT_SET.has(c) &&
      !c.startsWith("i_") &&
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

const MAX_COUNT = 99_999_999;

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
function charKey(char: string): Key {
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
    return G_COMMANDS.has(command)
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
  const { count: count0, next } = readCount(keys, 0);
  const first = readCommand(keys, next);
  if (first === "incomplete") return { status: "incomplete", operator: false };
  if (first === "invalid") return { status: "invalid" };
  const base = { count0, command: first.command };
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

function countKeys(count: number): Key[] {
  return count > 0 ? Array.from(String(count)) : [];
}

/** The keys of one command name, such as `["g", "~"]` or `["<C-a>"]`. */
function nameKeys(command: string): Key[] {
  return command.startsWith("<") ? [command] : Array.from(command);
}

/** The keys that type `parsed`, in canonical form (`guu`, not `gugu`). */
export function commandKeys(parsed: ParsedCommand): Key[] {
  const keys = [...countKeys(parsed.count0), ...nameKeys(parsed.command)];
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

function isBefore(a: Pos, b: Pos): boolean {
  return a.line < b.line || (a.line === b.line && a.col < b.col);
}

/** Neovim's `cursor_down`: false when already on the last line. */
function cursorDown(editor: Editor, n: number): boolean {
  if (n > 0 && editor.cursor.line >= editor.lineCount - 1) return false;
  editor.cursor.line = Math.min(editor.cursor.line + n, editor.lineCount - 1);
  editor.coladvance(editor.curswant);
  return true;
}

/** Neovim's `cursor_up`: false when already on the first line. */
function cursorUp(editor: Editor, n: number): boolean {
  if (n > 0 && editor.cursor.line <= 0) return false;
  editor.cursor.line = Math.max(editor.cursor.line - n, 0);
  editor.coladvance(editor.curswant);
  return true;
}

/**
 * Neovim's `adjust_cursor`: a motion that ends past the last character of
 * a line ends on it instead, and includes it.
 */
function adjustCursor(editor: Editor, oap: OpArg): void {
  const cursor = editor.cursor;
  if (cursor.col > 0 && editor.gchar() === "") {
    cursor.col = prevCol(editor.text, cursor.col);
    oap.inclusive = true;
  }
}

/** `h`, `<BS>` and `<C-h>`: Neovim's `nv_left`. */
function left(editor: Editor, oap: OpArg, count: number, wrap: boolean): void {
  const cursor = editor.cursor;
  oap.motionType = "char";
  oap.inclusive = false;
  for (let n = count; n > 0; n--) {
    if (cursor.col > 0) {
      cursor.col = prevCol(editor.text, cursor.col);
      editor.setCurswant = true;
      continue;
    }
    if (wrap && cursor.line > 0) {
      cursor.line--;
      editor.coladvance(MAXCOL);
      editor.setCurswant = true;
      // Deleting back over a line break takes the last character too.
      if ((oap.op === "d" || oap.op === "c") && editor.text !== "") {
        if (editor.gchar() !== "")
          cursor.col = nextCol(editor.text, cursor.col);
        oap.noAdjOpEnd = true;
      }
      continue;
    }
    if (oap.op === null && n === count) editor.beepFlush();
    break;
  }
}

/** `l` and `<Space>`: Neovim's `nv_right`. */
function right(editor: Editor, oap: OpArg, count: number, wrap: boolean): void {
  const cursor = editor.cursor;
  oap.motionType = "char";
  oap.inclusive = false;
  for (let n = count; n > 0; n--) {
    const text = editor.text;
    const next = nextCol(text, cursor.col);
    if (cursor.col < text.length && next < text.length) {
      cursor.col = next;
      editor.setCurswant = true;
      continue;
    }
    if (wrap && cursor.line < editor.lineCount - 1) {
      // With an operator the first step past the end takes the last
      // character, the next one the line break.
      if (oap.op !== null && !oap.inclusive && text !== "") {
        oap.inclusive = true;
      } else {
        cursor.line++;
        cursor.col = 0;
        editor.setCurswant = true;
        oap.inclusive = false;
      }
      continue;
    }
    if (oap.op === null) {
      if (n === count) editor.beepFlush();
    } else if (text !== "") {
      oap.inclusive = true;
    }
    break;
  }
}

/** `g_`: the last non-blank character, `count - 1` lines down. */
function lastNonBlank(editor: Editor, count: number): boolean {
  editor.curswant = MAXCOL;
  if (!cursorDown(editor, count - 1)) return false;
  const text = editor.text;
  const cursor = editor.cursor;
  if (cursor.col > 0 && cursor.col >= text.length) cursor.col = lastCol(text);
  while (cursor.col > 0 && isWhite(text.charAt(cursor.col))) {
    cursor.col = prevCol(text, cursor.col);
  }
  editor.setCurswant = true;
  return true;
}

/** Neovim's `searchc`: `f`, `F`, `t`, `T`, `;` and `,`. */
function findChar(
  editor: Editor,
  oap: OpArg,
  find: LastFind,
  count: number,
  stop: boolean,
): boolean {
  oap.inclusive = find.forward;
  const col = searchChar(editor.text, editor.cursor.col, find, count, stop);
  if (col === null) return false;
  editor.cursor.col = col;
  editor.setCurswant = true;
  return true;
}

/**
 * `%` with an operator, which Neovim's default matchit plugin maps. Without
 * a count it selects up to the match, including the whole matched word
 * (a comment end, `#endif`), or only the character under the cursor when there is no
 * match. With a count it is a charwise exclusive jump.
 */
function matchitOperator(editor: Editor, oap: OpArg, count0: number): boolean {
  const cursor = editor.cursor;
  oap.motionType = "char";
  oap.inclusive = false;
  if (count0 !== 0) {
    if (count0 > 100) return true;
    cursor.line = percentLine(editor.lineCount, count0);
    editor.beginlineSol();
    return true;
  }
  const start = { ...cursor };
  if (matchPair(editor.lines, cursor) && isBefore(start, cursor)) {
    const end = matchTokenEnd(editor.lines, cursor);
    if (end - 1 > cursor.col) cursor.col = end - 1;
  }
  oap.isVisual = true;
  editor.setCurswant = true;
  return true;
}

/**
 * Runs a motion, moving the cursor and recording in `oap` how an operator
 * uses it. Returns false when it failed (Neovim's `clearopbeep`).
 */
function runMotion(
  editor: Editor,
  oap: OpArg,
  command: MotionCommand,
  count0: number,
  char: string | undefined,
): boolean {
  const count1 = Math.max(count0, 1);
  const cursor = editor.cursor;
  const lines = editor.lines;
  const operating = oap.op !== null;
  switch (command) {
    case "h":
      left(editor, oap, count1, false);
      return true;
    case "<BS>":
    case "<C-h>":
      left(editor, oap, count1, true);
      return true;
    case "l":
      right(editor, oap, count1, false);
      return true;
    case " ":
      right(editor, oap, count1, true);
      return true;
    case "j":
    case "k":
      oap.motionType = "line";
      return command === "j"
        ? cursorDown(editor, count1)
        : cursorUp(editor, count1);
    // Neovim's `nv_down` and `nv_up` with `cap->arg` set: the line move,
    // then `beginline(BL_WHITE | BL_FIX)` when it worked.
    case "+":
    case "<CR>":
    case "-": {
      oap.motionType = "line";
      const moved =
        command === "-" ? cursorUp(editor, count1) : cursorDown(editor, count1);
      if (moved) editor.beginlineWhite(true);
      return moved;
    }
    case "w":
    case "W":
    case "e":
    case "E": {
      // Neovim's `nv_wordcmd`. `cw` on a non-blank works like `ce`.
      const start = { ...cursor };
      const bigword = command === "W" || command === "E";
      let wordEnd = command === "e" || command === "E";
      let stop = false;
      oap.inclusive = wordEnd;
      if (!wordEnd && oap.op === "c") {
        const c = editor.gchar();
        if (c !== "" && !isWhite(c)) {
          oap.inclusive = true;
          wordEnd = true;
          stop = true;
        }
      }
      oap.motionType = "char";
      editor.setCurswant = true;
      const ok = wordEnd
        ? endWord(lines, cursor, count1, bigword, stop, false)
        : fwdWord(lines, cursor, count1, bigword, operating);
      if (isBefore(start, cursor)) adjustCursor(editor, oap);
      return ok || operating;
    }
    case "b":
    case "B":
      oap.motionType = "char";
      oap.inclusive = false;
      editor.setCurswant = true;
      return bckWord(lines, cursor, count1, command === "B", false);
    case "ge":
    case "gE":
      oap.motionType = "char";
      oap.inclusive = true;
      editor.setCurswant = true;
      return bckendWord(lines, cursor, count1, command === "gE", false);
    case "0":
      // Neovim's `beginline(0)`: the desired column is only marked for
      // update, so an operator still reads the old one (`<0` with
      // 'nostartofline').
      oap.motionType = "char";
      oap.inclusive = false;
      cursor.col = 0;
      editor.setCurswant = true;
      return true;
    case "^":
      oap.motionType = "char";
      oap.inclusive = false;
      editor.beginlineWhite(true);
      return true;
    case "$":
      oap.motionType = "char";
      oap.inclusive = true;
      editor.curswant = MAXCOL;
      return cursorDown(editor, count1 - 1);
    case "g_":
      oap.motionType = "char";
      oap.inclusive = true;
      return lastNonBlank(editor, count1);
    case "f":
    case "F":
    case "t":
    case "T": {
      oap.motionType = "char";
      const find: LastFind = {
        char: char ?? "",
        forward: command === "f" || command === "t",
        till: command === "t" || command === "T",
      };
      // A search replayed by `.` is not remembered for `;`.
      if (!editor.stuffed) editor.lastFind = find;
      return findChar(editor, oap, find, count1, true);
    }
    case ";":
    case ",": {
      oap.motionType = "char";
      const last = editor.lastFind;
      if (!last) return false;
      const find = {
        ...last,
        forward: command === ";" ? last.forward : !last.forward,
      };
      return findChar(editor, oap, find, count1, !(count1 === 1 && last.till));
    }
    case "gg":
    case "G": {
      oap.motionType = "line";
      const lnum =
        count0 !== 0 ? count0 : command === "gg" ? 1 : editor.lineCount;
      cursor.line = Math.min(Math.max(lnum, 1), editor.lineCount) - 1;
      editor.beginlineSol();
      return true;
    }
    case "%":
      if (operating) return matchitOperator(editor, oap, count0);
      if (count0 !== 0) {
        if (count0 > 100) return false;
        oap.motionType = "line";
        cursor.line = percentLine(editor.lineCount, count0);
        editor.beginlineSol();
        return true;
      }
      oap.motionType = "char";
      oap.inclusive = true;
      if (!matchPair(lines, cursor)) return false;
      editor.setCurswant = true;
      return true;
    case "(":
    case ")":
      // Neovim's `nv_brace`.
      oap.motionType = "char";
      oap.useRegOne = true;
      oap.inclusive = false;
      editor.setCurswant = true;
      if (!findSent(lines, cursor, command === ")", count1)) return false;
      adjustCursor(editor, oap);
      return true;
    case "{":
    case "}": {
      // Neovim's `nv_findpar`: forward to the end of the buffer includes the
      // last character.
      oap.motionType = "char";
      oap.inclusive = false;
      oap.useRegOne = true;
      editor.setCurswant = true;
      const forward = command === "}";
      if (!findPar(lines, cursor, forward, count1)) return false;
      if (forward && cursor.line === lines.length - 1 && editor.text !== "")
        oap.inclusive = true;
      return true;
    }
  }
}

/** Neovim's `nv_lineop`: `dd`, `cc`, `yy`, `>>` and the like. */
function lineOperator(editor: Editor, oap: OpArg, count1: number): boolean {
  oap.motionType = "line";
  if (!cursorDown(editor, count1 - 1)) return false;
  if (oap.op === "d" || oap.op === "<" || oap.op === ">") editor.beginlineSol();
  else if (oap.op !== "y") editor.beginlineWhite(true);
  return true;
}

/** Multiplies the operator and motion counts, as Neovim's `normal_cmd`. */
function totalCount(count0: number, motionCount0: number): number {
  if (count0 === 0) return motionCount0;
  if (motionCount0 === 0) return count0;
  return Math.min(count0 * motionCount0, MAX_COUNT);
}

/** Runs an operator with its motion, text object or line. */
function runOperator(
  editor: Editor,
  op: Operator,
  motion: ParsedMotion,
  total0: number,
  oldCol: number,
): void {
  const oap = newOpArg(op, editor.cursor);
  const count1 = Math.max(total0, 1);
  let ok: boolean;
  if (motion.command === "line") {
    ok = lineOperator(editor, oap, count1);
  } else if (TEXT_OBJECT_SET.has(motion.command)) {
    ok = selectObject(
      editor,
      oap,
      motion.command.charAt(0) === "a",
      motion.command.charAt(1),
      count1,
    );
  } else {
    ok = runMotion(
      editor,
      oap,
      motion.command as MotionCommand,
      total0,
      motion.char,
    );
  }
  if (!ok) {
    editor.beepFlush();
    return;
  }
  const keys = commandKeys({
    count0: total0,
    command: op,
    motion: { ...motion, count0: 0 },
  });
  doPendingOperator(editor, oap, oldCol, keys);
}

/** The operator commands the shorthands `x`, `X`, `D`, `C`, `s`, `S` and `Y` run. */
const SHORTHANDS: Readonly<
  Record<string, { op: Operator; motion: MotionCommand | "line" }>
> = {
  x: { op: "d", motion: "l" },
  X: { op: "d", motion: "h" },
  D: { op: "d", motion: "$" },
  C: { op: "c", motion: "$" },
  s: { op: "c", motion: "l" },
  S: { op: "c", motion: "line" },
  Y: { op: "y", motion: "$" },
};

/**
 * Feeds `keys` as if Neovim read them from its stuff buffer: not mapped,
 * not filtered, and stopped by a failing command.
 */
function stuffKeys(editor: Editor, keys: readonly Key[]): void {
  const wasStuffed = editor.stuffed;
  editor.stuffed = true;
  editor.flushed = false;
  for (const key of keys) {
    if (editor.flushed) break;
    if (editor.mode === "normal") normalKey(editor, key);
    else insertKey(editor, key);
  }
  editor.pending = [];
  editor.flushed = false;
  editor.stuffed = wasStuffed;
}

/** `r{char}`: Neovim's `nv_replace`. */
function replaceCommand(
  editor: Editor,
  char: string,
  count0: number,
  count1: number,
): void {
  const text = editor.text;
  let end = editor.cursor.col;
  for (let n = 0; n < count1; n++) {
    if (end >= text.length) {
      editor.beepFlush();
      return;
    }
    end = nextCol(text, end);
  }
  if (char === "\t") {
    // With 'smarttab' a tab goes through Replace mode, to get the indent
    // right.
    stuffKeys(editor, [...countKeys(count1), "R", "<Tab>", "<Esc>"]);
    return;
  }
  if (char === "\r" || char === "\n") {
    // The characters are deleted and one line break inserted, whatever the
    // count.
    editor.uSaveCursor();
    const col = editor.cursor.col;
    editor.setText(text.slice(0, col) + text.slice(end));
    startInsert(editor, "r", count1, [...countKeys(count0), "r"]);
    const wasStuffed = editor.stuffed;
    editor.stuffed = true;
    insertKey(editor, "<CR>");
    insertKey(editor, "<Esc>");
    editor.stuffed = wasStuffed;
    return;
  }
  editor.redo = [...countKeys(count0), "r", charKey(char)];
  replaceChars(editor, char, count1);
}

/** `.`: Neovim's `nv_dot`, with a count replacing the original one. */
function dot(editor: Editor, count0: number): void {
  const last = editor.redo;
  if (!last) {
    editor.beepFlush();
    return;
  }
  let keys = last;
  if (count0 > 0) {
    let i = 0;
    while (i < keys.length && /^[0-9]$/.test(keys[i] ?? "")) i++;
    keys = [...countKeys(count0), ...keys.slice(i)];
  }
  stuffKeys(editor, keys);
}

/** Runs a complete normal-mode command. */
export function runNormal(editor: Editor, parsed: ParsedCommand): void {
  editor.updateCurswant();
  const oldCol = editor.curswant;
  const { count0, command } = parsed;
  const count1 = Math.max(count0, 1);
  const cursor = editor.cursor;
  const prefix = [...countKeys(count0), ...nameKeys(command)];

  if (parsed.motion) {
    runOperator(
      editor,
      command as Operator,
      parsed.motion,
      totalCount(count0, parsed.motion.count0),
      oldCol,
    );
    editor.checkCursor();
    return;
  }
  if (MOTION_SET.has(command)) {
    const oap = newOpArg(null, cursor);
    if (!runMotion(editor, oap, command as MotionCommand, count0, parsed.char))
      editor.beepFlush();
    editor.checkCursor();
    return;
  }
  const shorthand = SHORTHANDS[command];
  if (shorthand) {
    runOperator(
      editor,
      shorthand.op,
      { count0: 0, command: shorthand.motion },
      count0,
      oldCol,
    );
    editor.checkCursor();
    return;
  }
  switch (command) {
    case "i":
    case "a":
    case "I":
    case "A":
    case "o":
    case "O":
    case "R":
      startInsert(editor, command, count1, prefix);
      return;
    case "u":
      undo(editor, count1);
      break;
    case "<C-r>":
      redo(editor, count1);
      break;
    case "r":
      replaceCommand(editor, parsed.char ?? "", count0, count1);
      break;
    case "~":
      if (editor.text === "") {
        editor.beepFlush();
        break;
      }
      editor.redo = prefix;
      swapChars(editor, count1);
      break;
    case "J":
    case "gJ": {
      // Neovim's `nv_join`: two lines at least, fewer near the end.
      let n = Math.max(count0, 2);
      if (cursor.line + n > editor.lineCount) {
        if (n <= 2) {
          editor.beepFlush();
          break;
        }
        n = editor.lineCount - cursor.line;
      }
      editor.redo = [...countKeys(n), ...nameKeys(command)];
      doJoin(editor, n, command === "J", true, true);
      break;
    }
    case "p":
    case "P":
      editor.redo = prefix;
      doPut(editor, command === "p", count1);
      break;
    case "<C-a>":
    case "<C-x>":
      editor.redo = prefix;
      addSub(editor, command === "<C-x>", count1);
      break;
    case ".":
      dot(editor, count0);
      return;
    default:
      // Motions, operators and their shorthands are handled above.
      break;
  }
  editor.checkCursor();
}

/** Decides whether a complete command may run. */
export type CommandFilter = (command: NormalCommand) => boolean;

/**
 * Handles one key in normal mode. A complete command that `allows` rejects
 * is dropped, like an unknown one, and the first rejected part (operator
 * or motion) is returned so the caller can say why.
 */
export function normalKey(
  editor: Editor,
  key: Key,
  allows: CommandFilter = () => true,
): NormalCommand | null {
  // Every typed key closes the open undo block (Neovim's `may_sync_undo`);
  // keys replayed by `.` do not.
  if (!editor.stuffed) editor.uSync();
  editor.pending = [...editor.pending, key];
  const result = parseNormal(editor.pending);
  if (result.status === "incomplete") return null;
  editor.pending = [];
  if (result.status === "invalid") {
    if (result.setCurswant) editor.setCurswant = true;
    else if (key !== "<Esc>") editor.beepFlush();
    return null;
  }
  const blocked = commandParts(result.parsed).find((part) => !allows(part));
  if (blocked !== undefined) return blocked;
  runNormal(editor, result.parsed);
  return null;
}
