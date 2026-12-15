/**
 * Normal mode: parsing a command (count, keys, argument) and running it.
 * Each command follows its `nv_*` function in Neovim's `normal.c`.
 */
import { MAXCOL, type Editor } from "./editor";
import { startInsert } from "./insert";
import type { Key } from "./keys";
import {
  adjustCursor,
  bckWord,
  bckendWord,
  endWord,
  findPar,
  findSent,
  fwdWord,
  matchPair,
  percentLine,
  searchChar,
  type LastFind,
  type Pos,
} from "./motions";
import { isWhite, lastCol, nextCol, prevCol } from "./text";
import { redo, undo } from "./undo";

/** Every normal-mode command the engine knows, by the keys that run it. */
export const NORMAL_COMMANDS = [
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
  "i",
  "a",
  "I",
  "A",
  "o",
  "O",
  "u",
  "<C-r>",
] as const;

export type NormalCommand = (typeof NORMAL_COMMANDS)[number];

const SINGLE_KEY = new Set<string>(
  NORMAL_COMMANDS.filter((c) => c.length === 1 || c.startsWith("<")),
);
const G_COMMANDS = new Set<string>(["ge", "gE", "g_", "gg"]);
const CHAR_ARG = new Set<string>(["f", "F", "t", "T"]);

/** A fully typed normal-mode command. */
export interface ParsedCommand {
  /** The count typed before the command, 0 when there was none. */
  count0: number;
  command: NormalCommand;
  /** The character argument of `f`, `F`, `t` and `T`. */
  char?: string;
}

export type ParseResult =
  | { status: "incomplete" }
  | { status: "invalid" }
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

/** Parses the keys of a normal-mode command typed so far. */
export function parseNormal(keys: readonly Key[]): ParseResult {
  let i = 0;
  let count = 0;
  let hasCount = false;
  for (; i < keys.length; i++) {
    const key = keys[i] ?? "";
    if (!/^[0-9]$/.test(key) || (key === "0" && !hasCount)) break;
    count = Math.min(count * 10 + Number(key), MAX_COUNT);
    hasCount = true;
  }
  const first = keys[i];
  if (first === undefined) return { status: "incomplete" };
  const second = keys[i + 1];
  const complete = (command: NormalCommand, char?: string): ParseResult => ({
    status: "complete",
    parsed:
      char === undefined
        ? { count0: count, command }
        : { count0: count, command, char },
  });
  if (first === "g") {
    if (second === undefined) return { status: "incomplete" };
    const command = `g${second}`;
    return G_COMMANDS.has(command)
      ? complete(command as NormalCommand)
      : { status: "invalid" };
  }
  if (CHAR_ARG.has(first)) {
    if (second === undefined) return { status: "incomplete" };
    const char = keyChar(second);
    return char === null
      ? { status: "invalid" }
      : complete(first as NormalCommand, char);
  }
  return SINGLE_KEY.has(first)
    ? complete(first as NormalCommand)
    : { status: "invalid" };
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

/** `h`, `<BS>` and `<C-h>`; only the last two wrap to the previous line. */
function left(editor: Editor, count: number, wrap: boolean): void {
  const cursor = editor.cursor;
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
      continue;
    }
    break;
  }
}

/** `l` and `<Space>`; only the latter wraps to the next line. */
function right(editor: Editor, count: number, wrap: boolean): void {
  const cursor = editor.cursor;
  for (let n = count; n > 0; n--) {
    const next = nextCol(editor.text, cursor.col);
    if (cursor.col < editor.text.length && next < editor.text.length) {
      cursor.col = next;
      editor.setCurswant = true;
      continue;
    }
    if (wrap && cursor.line < editor.lineCount - 1) {
      cursor.line++;
      cursor.col = 0;
      editor.setCurswant = true;
      continue;
    }
    break;
  }
}

/** `g_`: the last non-blank character, `count - 1` lines down. */
function lastNonBlank(editor: Editor, count: number): void {
  editor.curswant = MAXCOL;
  if (!cursorDown(editor, count - 1)) return;
  const text = editor.text;
  const cursor = editor.cursor;
  if (cursor.col > 0 && cursor.col >= text.length) cursor.col = lastCol(text);
  while (cursor.col > 0 && isWhite(text.charAt(cursor.col))) {
    cursor.col = prevCol(text, cursor.col);
  }
  editor.setCurswant = true;
}

function findChar(
  editor: Editor,
  find: LastFind,
  count: number,
  stop: boolean,
): void {
  const col = searchChar(editor.text, editor.cursor.col, find, count, stop);
  if (col === null) return;
  editor.cursor.col = col;
  editor.setCurswant = true;
}

/** Runs a complete normal-mode command. */
export function runNormal(editor: Editor, parsed: ParsedCommand): void {
  editor.updateCurswant();
  const { count0, command } = parsed;
  const count1 = Math.max(count0, 1);
  const cursor = editor.cursor;
  const lines = editor.lines;
  switch (command) {
    case "h":
      left(editor, count1, false);
      break;
    case "<BS>":
    case "<C-h>":
      left(editor, count1, true);
      break;
    case "l":
      right(editor, count1, false);
      break;
    case " ":
      right(editor, count1, true);
      break;
    case "j":
      cursorDown(editor, count1);
      break;
    case "k":
      cursorUp(editor, count1);
      break;
    // Neovim's `nv_down` and `nv_up` with `cap->arg` set: the line move,
    // then `beginline(BL_WHITE | BL_FIX)` when it worked.
    case "+":
    case "<CR>":
      if (cursorDown(editor, count1)) editor.beginlineWhite(true);
      break;
    case "-":
      if (cursorUp(editor, count1)) editor.beginlineWhite(true);
      break;
    case "w":
    case "W":
    case "e":
    case "E": {
      const start = { ...cursor };
      editor.setCurswant = true;
      const bigword = command === "W" || command === "E";
      if (command === "e" || command === "E")
        endWord(lines, cursor, count1, bigword, false, false);
      else fwdWord(lines, cursor, count1, bigword, false);
      if (isBefore(start, cursor)) adjustCursor(lines, cursor);
      break;
    }
    case "b":
    case "B":
      editor.setCurswant = true;
      bckWord(lines, cursor, count1, command === "B", false);
      break;
    case "ge":
    case "gE":
      editor.setCurswant = true;
      bckendWord(lines, cursor, count1, command === "gE", false);
      break;
    case "0":
      cursor.col = 0;
      editor.setCurswant = true;
      break;
    case "^":
      editor.beginlineWhite(true);
      break;
    case "$":
      editor.curswant = MAXCOL;
      cursorDown(editor, count1 - 1);
      break;
    case "g_":
      lastNonBlank(editor, count1);
      break;
    case "f":
    case "F":
    case "t":
    case "T": {
      const find: LastFind = {
        char: parsed.char ?? "",
        forward: command === "f" || command === "t",
        till: command === "t" || command === "T",
      };
      editor.lastFind = find;
      findChar(editor, find, count1, true);
      break;
    }
    case ";":
    case ",": {
      const last = editor.lastFind;
      if (!last) break;
      const find = {
        ...last,
        forward: command === ";" ? last.forward : !last.forward,
      };
      findChar(editor, find, count1, !(count1 === 1 && last.till));
      break;
    }
    case "gg":
    case "G": {
      const lnum =
        count0 !== 0 ? count0 : command === "gg" ? 1 : editor.lineCount;
      cursor.line = Math.min(Math.max(lnum, 1), editor.lineCount) - 1;
      editor.beginlineSol();
      break;
    }
    case "%":
      if (count0 !== 0) {
        if (count0 > 100) break;
        cursor.line = percentLine(editor.lineCount, count0);
        editor.beginlineSol();
      } else if (matchPair(lines, cursor)) {
        editor.setCurswant = true;
      }
      break;
    case "(":
    case ")":
      editor.setCurswant = true;
      if (findSent(lines, cursor, command === ")", count1))
        adjustCursor(lines, cursor);
      break;
    case "{":
    case "}":
      editor.setCurswant = true;
      findPar(lines, cursor, command === "}", count1);
      break;
    case "i":
    case "a":
    case "I":
    case "A":
    case "o":
    case "O":
      startInsert(editor, command, count1);
      return;
    case "u":
      undo(editor, count1);
      break;
    case "<C-r>":
      redo(editor, count1);
      break;
  }
  editor.checkCursor();
}

/** Decides whether a complete command may run. */
export type CommandFilter = (command: NormalCommand) => boolean;

/**
 * Handles one key in normal mode. A complete command that `allows` rejects
 * is dropped, like an unknown one, and returned so the caller can say why.
 */
export function normalKey(
  editor: Editor,
  key: Key,
  allows: CommandFilter = () => true,
): NormalCommand | null {
  editor.pending = [...editor.pending, key];
  const result = parseNormal(editor.pending);
  if (result.status === "incomplete") return null;
  editor.pending = [];
  if (result.status !== "complete") return null;
  if (!allows(result.parsed.command)) return result.parsed.command;
  runNormal(editor, result.parsed);
  return null;
}
