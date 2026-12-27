/**
 * Ex commands, typed after `:`, ported from Neovim's `ex_docmd.c`
 * (`do_one_cmd`, `parse_cmd_address`, `get_address`, `find_ex_command`,
 * `separate_nextcmd`, `ex_operators`, `ex_copymove`) and `ex_cmds.c`
 * (`do_move`, `ex_copy`, `ex_global`).
 *
 * The engine has the commands in `EX_COMMANDS`. Line numbers here are 1-based
 * like Neovim's, as 0 is a valid address: before the first line.
 */
import type { NormalCommand } from "./commands";
import { MAXCOL, type Editor } from "./editor";
import type { Key } from "./keys";
import { textToKeys } from "./macro";
import { markPosition } from "./marks";
import { newOpArg, opDelete, opShift } from "./operators";
import { execRegex } from "./regex";
import { isRegisterChar } from "./registers";
import {
  doSearch,
  lastPattern,
  searchRegcomp,
  searchit,
  skipRegexp,
  type PatternSlot,
  type SearchitState,
} from "./search";
import {
  checkDelimiter,
  hasPattern,
  parseFlags,
  splitSubstitute,
  substitute,
  substituteMessage,
} from "./substitute";
import { colForByte, isWhite } from "./text";

/** The commands the engine has, by their full names. */
type ExName =
  | "delete"
  | "move"
  | "copy"
  | "t"
  | ">"
  | "<"
  | "substitute"
  | "&"
  | "~"
  | "global"
  | "vglobal"
  | "normal"
  | "print"
  | "nohlsearch";

/** What a command takes (Neovim's `cmd_argt`). */
interface ExCommand {
  readonly name: ExName;
  /** The shortest abbreviation, in letters. */
  readonly least: number;
  /** How skills name the command, or null for one that is always allowed. */
  readonly part: NormalCommand | null;
  /** A `|` ends it, and a `"` starts a comment (`EX_TRLBAR`). */
  readonly bar?: true;
  /** Takes `!` (`EX_BANG`). */
  readonly bang?: true;
  /** Takes a count after it (`EX_COUNT`). */
  readonly count?: true;
  /** Takes the flags `p`, `l` and `#` (`EX_FLAGS`). */
  readonly flags?: true;
  /** Works on the whole text without a range (`EX_DFLALL`). */
  readonly all?: true;
  /** Takes no range. */
  readonly noRange?: true;
}

const EX_COMMANDS: readonly ExCommand[] = [
  { name: "delete", least: 1, part: ":d", bar: true, count: true },
  { name: "move", least: 1, part: ":m", bar: true },
  { name: "copy", least: 2, part: ":t", bar: true },
  { name: "t", least: 1, part: ":t", bar: true },
  { name: ">", least: 1, part: ":>", bar: true, count: true, flags: true },
  { name: "<", least: 1, part: ":<", bar: true, count: true, flags: true },
  { name: "substitute", least: 1, part: ":s" },
  { name: "&", least: 1, part: ":s" },
  { name: "~", least: 1, part: ":s" },
  { name: "global", least: 1, part: ":g", bang: true, all: true },
  { name: "vglobal", least: 1, part: ":v", all: true },
  { name: "normal", least: 4, part: ":norm", bang: true },
  { name: "print", least: 1, part: null, bar: true, count: true, flags: true },
  { name: "nohlsearch", least: 3, part: null, bar: true, noRange: true },
];

/** An error that stops a command; without a message it was given already. */
class ExError extends Error {
  constructor(readonly text: string | null) {
    super(text ?? "");
  }
}

const INVALID_RANGE = "E16: Invalid range";

/** Neovim's `MAXLNUM`: no address. */
const NO_ADDRESS = 0x7fffffff;

/** Runs `keys` as `:normal` does, on each line of a range or just once. */
export type RunNormalKeys = (
  editor: Editor,
  keys: readonly Key[],
  range: { readonly line1: number; readonly line2: number } | null,
) => void;

function skipWhite(text: string, from: number): number {
  let p = from;
  while (isWhite(text.charAt(p))) p++;
  return p;
}

/** Neovim's `skip_colon_white`, with the white space before a colon too. */
function skipColons(text: string, from: number): number {
  let p = skipWhite(text, from);
  while (text[p] === ":") p = skipWhite(text, p + 1);
  return p;
}

/** Neovim's `skip_range`: where the command after a range starts. */
function skipRange(text: string, from: number): number {
  let p = from;
  while (
    p < text.length &&
    " \t0123456789.$%'/?-+,;\\".includes(text[p] ?? "")
  ) {
    const ch = text[p];
    if (ch === "\\") {
      if (!/^[?/&]$/.test(text.charAt(p + 1))) break;
      p++;
    } else if (ch === "'") {
      p++;
    } else if (ch === "/" || ch === "?") {
      p++;
      while (p < text.length && text[p] !== ch) {
        if (text[p] === "\\" && p + 1 < text.length) p++;
        p++;
      }
    }
    p++;
  }
  p = Math.min(p, text.length);
  if (text[p] === "*") p = skipWhite(text, p + 1);
  return skipColons(text, p);
}

/**
 * Neovim's `find_ex_command`: the command named at `from` and where its name
 * ends, or null for one the engine does not have.
 */
function findCommand(
  text: string,
  from: number,
): { command: ExCommand; next: number } | null {
  const byName = (name: ExName) => EX_COMMANDS.find((c) => c.name === name);
  const letters = /^[a-zA-Z]+/.exec(text.slice(from))?.[0] ?? "";
  // `:s` may have its flags right after it (Neovim's `one_letter_cmd`).
  if (/^s(c(?![sr])(?!.i|..p)|g|i(?![mlg])|I|r(?!e))/.test(text.slice(from))) {
    const command = byName("substitute");
    return command ? { command, next: from + 1 } : null;
  }
  if (letters === "") {
    const command = byName(text.charAt(from) as ExName);
    return command ? { command, next: from + 1 } : null;
  }
  // `:dl` and `:dp` are `:d` with a flag to print the line.
  const flagged = /^(d[elt]*)[lp]$/.exec(letters)?.[1];
  const name =
    flagged !== undefined && "delete".startsWith(flagged) ? flagged : letters;
  const command = EX_COMMANDS.find(
    (c) => c.name.startsWith(name) && name.length >= c.least,
  );
  return command ? { command, next: from + letters.length } : null;
}

/** A range as typed: its lines, and how many addresses it has. */
export interface ExRange {
  readonly line1: number;
  readonly line2: number;
  readonly addresses: number;
  /** Where the range ends in the text. */
  readonly next: number;
}

/** The line of mark `name` (Neovim's `mark_get` and `mark_check`). */
function markLine(editor: Editor, name: string): number {
  const mark = markPosition(editor, name);
  if (mark === "unknown") throw new ExError("E78: Unknown mark");
  if (mark === null) throw new ExError("E20: Mark not set");
  if (mark.line >= editor.lineCount)
    throw new ExError("E19: Mark has invalid line number");
  return mark.line + 1;
}

/** Neovim's `get_address`: one address, or `NO_ADDRESS`, and its end. */
function getAddress(
  editor: Editor,
  text: string,
  from: number,
): { line: number; next: number } {
  const cursor = editor.cursor;
  let p = skipWhite(text, from);
  let line = NO_ADDRESS;
  do {
    const ch = text.charAt(p);
    if (ch === ".") {
      p++;
      line = cursor.line + 1;
    } else if (ch === "$") {
      p++;
      line = editor.lineCount;
    } else if (ch === "'") {
      p++;
      // A quote at the end is no address, but gives no message either.
      if (p >= text.length) throw new ExError(null);
      line = markLine(editor, text.charAt(p));
      p++;
    } else if (ch === "/" || ch === "?") {
      // The search starts after the line, or before it going back, so it
      // never matches on the line itself.
      const saved = { ...cursor };
      if (line > 0 && line !== NO_ADDRESS)
        cursor.line = Math.min(line, editor.lineCount) - 1;
      cursor.col = ch === "/" && cursor.line >= 0 ? MAXCOL : 0;
      const state: SearchitState = { wrapped: false };
      const rest = text.slice(p + 1);
      const found = doSearch(editor, null, ch, rest, 1, {
        address: true,
        state,
      });
      line = editor.cursor.line + 1;
      editor.cursor = saved;
      if (found === 0) throw new ExError(null);
      p += 1 + (state.length ?? 0);
      return offsets(editor, text, p, line, true);
    } else if (ch === "\\") {
      const kind = text.charAt(p + 1);
      if (kind === "" || !"/?&".includes(kind))
        throw new ExError("E10: \\ should be followed by /, ? or &");
      const pos = {
        line: (line === NO_ADDRESS ? cursor.line + 1 : line) - 1,
        col: kind === "?" ? 0 : MAXCOL,
      };
      const use: PatternSlot = kind === "&" ? "substitute" : "search";
      const options = { message: true, use };
      const state = { wrapped: false };
      if (!searchit(editor, pos, kind !== "?", "", 1, options, state))
        throw new ExError(null);
      line = pos.line + 1;
      p += 2;
    } else {
      const digits = /^\d+/.exec(text.slice(p))?.[0];
      if (digits !== undefined) {
        line = Math.min(Number(digits), NO_ADDRESS - 1);
        p += digits.length;
      }
    }
    ({ line, next: p } = offsets(editor, text, p, line, false));
  } while (text[p] === "/" || text[p] === "?");
  return { line, next: p };
}

/**
 * The `+2` and `-` after an address. After a search (`searched`) another one
 * may follow, which `getAddress` goes on with.
 */
function offsets(
  editor: Editor,
  text: string,
  from: number,
  base: number,
  searched: boolean,
): { line: number; next: number } {
  let line = base;
  let p = from;
  for (;;) {
    p = skipWhite(text, p);
    const ch = text.charAt(p);
    if (!/^[-+0-9]$/.test(ch)) break;
    if (line === NO_ADDRESS) line = editor.cursor.line + 1;
    if (ch === "+" || ch === "-") p++;
    const digits = /^\d+/.exec(text.slice(p))?.[0] ?? "";
    const n = digits === "" ? 1 : Number(digits);
    p += digits.length;
    line += ch === "-" ? -n : n;
    if (line >= NO_ADDRESS)
      throw new ExError("E1247: Line number out of range");
  }
  if (searched && (text[p] === "/" || text[p] === "?")) {
    const saved = { ...editor.cursor };
    editor.cursor.line = Math.min(Math.max(line, 1), editor.lineCount) - 1;
    try {
      return getAddress(editor, text, p);
    } finally {
      editor.cursor = saved;
    }
  }
  return { line, next: p };
}

/** Neovim's `parse_cmd_address`: the range before a command. */
function parseRange(editor: Editor, text: string, from: number): ExRange {
  let line1 = 1;
  let line2 = 1;
  let addresses = 0;
  let p = from;
  let moved = false;
  let line: number;
  try {
    for (;;) {
      line1 = line2;
      line2 = Math.min(editor.cursor.line + 1, editor.lineCount);
      ({ line, next: p } = getAddress(editor, text, p));
      if (line !== NO_ADDRESS) line2 = line;
      else if (text[p] === "%") {
        p++;
        line1 = 1;
        line2 = editor.lineCount;
        addresses++;
      } else if (text[p] === "*") {
        p++;
        line1 = markLine(editor, "<");
        line2 = markLine(editor, ">");
        addresses++;
      }
      addresses++;
      if (text[p] === ";") {
        // The next address counts from this one. Line 0 is allowed here.
        // The cursor keeps its column in bytes.
        const { col } = editor.inBytes(editor.cursor);
        editor.cursor.line = line2 - 1;
        editor.cursor.col = colForByte(editor.text, col);
        if (line2 > 0) editor.checkCursor();
        moved = true;
      } else if (text[p] !== ",") break;
      p++;
    }
  } finally {
    if (moved) editor.checkCursor();
  }
  if (addresses === 1) {
    line1 = line2;
    if (line === NO_ADDRESS) addresses = 0;
  }
  return { line1, line2, addresses, next: p };
}

/**
 * The range typed at the start of `text`, for showing what a command being
 * typed is about; null when it is not a valid one.
 */
export function typedRange(editor: Editor, text: string): ExRange | null {
  try {
    return parseRange(editor, text, 0);
  } catch (error) {
    if (error instanceof ExError) return null;
    throw error;
  }
}

/** Neovim's `invalid_range` for a range of lines. */
function isInvalid(editor: Editor, line1: number, line2: number): boolean {
  return line1 < 0 || line2 < 0 || line1 > line2 || line2 > editor.lineCount;
}

/**
 * Neovim's `separate_nextcmd`: splits `args` at a `|`, takes a comment off,
 * and drops the backslash of `\|`, and white space at the end.
 */
function separateNext(args: string): { args: string; next: string | null } {
  let out = "";
  let next: string | null = null;
  for (let p = 0; p < args.length; p++) {
    const ch = args.charAt(p);
    if (ch === "\x16") {
      p++;
      out += args.charAt(p);
    } else if (ch === "|" || ch === '"' || ch === "\n") {
      if (out.endsWith("\\")) out = out.slice(0, -1) + ch;
      else {
        if (ch !== '"') next = args.slice(p + 1);
        break;
      }
    } else out += ch;
  }
  return {
    args: out.replace(/([^\\\x16])[ \t]+$/, "$1").replace(/^[ \t]+$/, ""),
    next,
  };
}

/** A command split into its name, `!` and arguments. */
interface ParsedEx {
  readonly command: ExCommand;
  readonly bang: boolean;
  /** Repeated `>` or `<`: how many times to shift. */
  readonly amount: number;
  readonly args: string;
  /** The command after `|`, when the arguments alone tell. */
  readonly next: string | null;
}

/** Splits the command at `from`, or null for one the engine does not have. */
function parseCommand(text: string, from: number): ParsedEx | null {
  const found = findCommand(text, from);
  if (found === null) return null;
  const { command } = found;
  let p = found.next;
  // `!` is a delimiter after `:s`.
  const bang = text[p] === "!" && command.name !== "substitute";
  if (bang) p++;
  p = skipWhite(text, p);
  let amount = 1;
  if (command.name === ">" || command.name === "<") {
    for (; text[p] === command.name; p++) amount++;
    p = skipWhite(text, p);
  }
  const rest = text.slice(p);
  return {
    command,
    bang,
    amount,
    ...(command.bar ? separateNext(rest) : { args: rest, next: null }),
  };
}

/** Splits what follows `:g` into its pattern and command. */
function splitGlobal(
  args: string,
): { pattern: string; use: PatternSlot | "last"; command: string } | null {
  if (args.startsWith("\\")) {
    const kind = args.charAt(1);
    if (kind === "" || !"/?&".includes(kind)) return null;
    return {
      pattern: "",
      use: kind === "&" ? "substitute" : "search",
      command: args.slice(2),
    };
  }
  const delim = String.fromCodePoint(args.codePointAt(0) ?? 0);
  const rest = args.slice(delim.length);
  const { end, pattern } = skipRegexp(rest, delim);
  return { pattern, use: "last", command: rest.slice(end + delim.length) };
}

/**
 * The commands on an ex line as skills name them, with those `:g` runs,
 * except that `:g` and `:v` bring `:d` with them. The keys of `:norm` are
 * commands of their own, checked as they run.
 */
export function exParts(line: string): NormalCommand[] {
  const parts: NormalCommand[] = [];
  let global = false;
  let rest: string | null = line;
  while (rest !== null) {
    const text: string = rest;
    rest = null;
    const start = skipColons(text, 0);
    if (start >= text.length || text[start] === '"') break;
    const at = skipRange(text, start);
    if (at >= text.length || text[at] === '"') {
      break;
    }
    if (text[at] === "|") {
      rest = text.slice(at + 1);
      continue;
    }
    const parsed = parseCommand(text, at);
    if (parsed === null) break;
    const { command, args } = parsed;
    if (command.part !== null && !(global && command.part === ":d"))
      parts.push(command.part);
    rest = parsed.next;
    if (command.part === ":g" || command.part === ":v") {
      global = true;
      rest = args === "" ? null : (splitGlobal(args)?.command ?? null);
    } else if (command.part === ":s") {
      const from =
        command.name === "substitute" && hasPattern(args)
          ? (splitSubstitute(args)?.next ?? args.length)
          : 0;
      const none = { all: false, error: true, count: false, ignoreCase: null };
      const flags = parseFlags(args, from, none).next;
      rest = /^\s*\d*\s*\|(.*)$/s.exec(args.slice(flags))?.[1] ?? null;
    }
  }
  return parts;
}

/** `:d`, `:>` and `:<`: Neovim's `ex_operators`. */
function lineOperator(
  editor: Editor,
  op: "d" | ">" | "<",
  line1: number,
  line2: number,
  register: string | null,
  amount: number,
): void {
  const oap = newOpArg(op, { line: line1 - 1, col: 0 });
  oap.end = { line: line2 - 1, col: 0 };
  oap.lineCount = line2 - line1 + 1;
  oap.motionType = "line";
  oap.regname = register;
  editor.setPcmark();
  editor.cursor.line = line1 - 1;
  editor.beginlineSol();
  if (op === "d") opDelete(editor, oap);
  else opShift(editor, oap, amount, false);
}

/** `:m`: Neovim's `do_move`. `dest` is the line to put the lines after. */
function moveLines(
  editor: Editor,
  line1: number,
  line2: number,
  dest: number,
): void {
  if (dest >= line1 && dest < line2)
    throw new ExError("E134: Cannot move a range of lines into itself");
  const count = line2 - line1 + 1;
  // The cursor ends on the last line moved, even when none has to move.
  const after = (dest >= line1 ? dest : dest + count) - 1;
  if (dest === line1 - 1 || dest === line2) {
    editor.cursor.line = after;
    return;
  }
  const texts = editor.lines.slice(line1 - 1, line2);
  editor.uSave(dest, dest + 1);
  editor.spliceLines(dest, 0, texts);
  editor.changedLine(editor.lineCount - count);
  // The lines are copied first, so those after `dest` are further down now.
  const from = line1 + (dest < line1 ? count : 0);
  editor.uSave(from - 1, from + count);
  editor.spliceLines(from - 1, count, []);
  const { lineCount } = editor;
  editor.mapMarks((line) => {
    // Neovim keeps the marks of the lines just past the text while it moves
    // the others, so marks left there by a delete go along.
    const past = line + 1 - lineCount;
    const lnum = past > 0 && past <= count ? line1 + past - 1 : line + 1;
    if (lnum >= line1 && lnum <= line2)
      return lnum - 1 + (dest > line2 ? dest - line2 : dest - line1 + 1);
    if (dest > line2 && lnum > line2 && lnum <= dest) return line - count;
    if (dest < line1 && lnum > dest && lnum < line1) return line + count;
    return line;
  });
  editor.emptyBuffer = false;
  editor.cursor.line = after;
  editor.changedLine(Math.min(line1 - 1, dest));
}

/** `:t` and `:co`: Neovim's `ex_copy`. */
function copyLines(
  editor: Editor,
  line1: number,
  line2: number,
  dest: number,
): void {
  const texts = editor.lines.slice(line1 - 1, line2);
  editor.uSave(dest, dest + 1);
  editor.insertLines(dest, texts);
  editor.cursor.line = dest + texts.length - 1;
}

/** `:g` and `:v`: Neovim's `ex_global` and `global_exe`. */
function runGlobal(
  editor: Editor,
  matching: boolean,
  args: string,
  range: { readonly line1: number; readonly line2: number },
  normal: RunNormalKeys,
): void {
  const { line1, line2 } = range;
  if (editor.globalBusy > 0 && (line1 !== 1 || line2 !== editor.lineCount))
    throw new ExError("E147: Cannot do :global recursive with a range");
  if (args === "")
    throw new ExError("E148: Regular expression missing from global");
  if (!args.startsWith("\\") && !checkDelimiter(editor, args.charAt(0))) return;
  const split = splitGlobal(args);
  if (split === null)
    throw new ExError("E10: \\ should be followed by /, ? or &");
  const slots: PatternSlot[] = ["search", "substitute"];
  const regex = searchRegcomp(editor, split.pattern, slots, split.use);
  if (regex === null) return;
  const command = split.command === "" ? "p" : split.command;
  const wanted = (lnum: number) =>
    (execRegex(regex, editor.lines[lnum - 1] ?? "") !== null) === matching;
  const runOn = (line: number): void => {
    editor.cursor = { line, col: 0 };
    runExLine(editor, command, normal);
  };
  if (editor.globalBusy > 0) {
    // Inside another `:g` it only looks at the line that one is on.
    if (wanted(editor.cursor.line + 1)) runOn(editor.cursor.line);
    return;
  }
  // The lines are marked first, as the command may change which match.
  const marked = editor.lines.map(
    (_, i) => i + 1 >= line1 && i + 1 <= line2 && wanted(i + 1),
  );
  if (!marked.includes(true)) {
    const pattern = lastPattern(editor)?.text ?? "";
    editor.message = matching
      ? `Pattern not found: ${pattern}`
      : `Pattern found in every line: ${pattern}`;
    return;
  }
  editor.setPcmark();
  editor.substituted = { matches: 0, lines: 0 };
  editor.globalBusy = 1;
  editor.globalLines = marked;
  // An error adds to `globalBusy`, which stops it.
  while (Number(editor.globalBusy) === 1) {
    const line = editor.globalLines.indexOf(true);
    if (line === -1) break;
    editor.globalLines[line] = false;
    runOn(line);
  }
  const failed = Number(editor.globalBusy) > 1;
  editor.globalBusy = 0;
  editor.globalLines = null;
  if (editor.substituted.matches > 0) editor.beginlineWhite(true);
  else editor.checkCursor();
  editor.view.valid = false;
  if (!failed) substituteMessage(editor, false);
}

/** Shows line `lnum` in the message area, as `:p` prints it. */
function printLine(editor: Editor, lnum: number): void {
  editor.message = editor.lines[lnum - 1] ?? "";
}

/** `:p`: Neovim's `ex_print`, showing the last line it would print. */
function print(editor: Editor, line2: number): void {
  editor.setPcmark();
  editor.cursor.line = line2 - 1;
  editor.beginlineSol();
  printLine(editor, line2);
}

/** Neovim's `do_one_cmd`: runs one command and returns what follows a `|`. */
function runOne(
  editor: Editor,
  text: string,
  normal: RunNormalKeys,
): string | null {
  const start = skipColons(text, 0);
  if (start >= text.length || text[start] === '"') return null;
  const range = parseRange(editor, text, start);
  let { line1, line2, addresses } = range;
  const at = skipColons(text, range.next);
  const bar = text[at] === "|";
  if (at >= text.length || text[at] === '"' || bar) {
    // Neovim's `ex_range_without_command`: `:5` goes to line 5.
    if (bar) {
      if (isInvalid(editor, line1, line2)) throw new ExError(INVALID_RANGE);
      print(editor, Math.max(line2, 1));
      return text.slice(at + 1);
    }
    if (addresses > 0) {
      if (line2 < 0) throw new ExError(INVALID_RANGE);
      editor.cursor.line = Math.min(Math.max(line2, 1), editor.lineCount) - 1;
      editor.beginlineSol();
    }
    return null;
  }
  const parsed = parseCommand(text, at);
  if (parsed === null)
    throw new ExError(`E492: Not an editor command here: ${text.slice(at)}`);
  const { command, bang, amount } = parsed;
  if (command.noRange && addresses > 0)
    throw new ExError("E481: No range allowed");
  if (bang && !command.bang) throw new ExError("E477: No ! allowed");
  if (!command.noRange) {
    // Neovim asks whether to swap the lines.
    if (line1 > line2 && editor.globalBusy === 0)
      throw new ExError("E493: Backwards range given");
    if (isInvalid(editor, line1, line2)) throw new ExError(INVALID_RANGE);
  }
  if (command.all && addresses === 0) {
    line1 = 1;
    line2 = editor.lineCount;
  }
  line1 = Math.max(line1, 1);
  line2 = Math.max(line2, 1);

  let { args } = parsed;
  let register: string | null = null;
  if (command.name === "delete" && /^[^\d]/.test(args)) {
    if (isRegisterChar(args.charAt(0))) {
      register = args.charAt(0);
      args = args.slice(skipWhite(args, 1));
    }
  }
  const digits = command.count ? /^\d+/.exec(args)?.[0] : undefined;
  if (digits !== undefined) {
    const count = Number(digits);
    if (count === 0) throw new ExError("E939: Positive count required");
    args = args.slice(skipWhite(args, digits.length));
    line1 = line2;
    line2 = Math.min(line2 + count - 1, editor.lineCount);
    addresses++;
  }
  let prints = false;
  if (command.flags) {
    const flags = /^(?:[lp#][ \t]*)*/.exec(args)?.[0] ?? "";
    prints = flags !== "";
    args = args.slice(flags.length);
  }
  // Those without an argument of their own.
  if ((command.count || command.noRange) && args !== "")
    throw new ExError(`E488: Trailing characters: ${args}`);

  switch (command.name) {
    case "delete":
      lineOperator(editor, "d", line1, line2, register, 1);
      break;
    case ">":
    case "<":
      lineOperator(editor, command.name, line1, line2, null, amount);
      break;
    case "move":
    case "copy":
    case "t": {
      const { line: dest } = getAddress(editor, args, 0);
      if (dest === NO_ADDRESS || dest < 0 || dest > editor.lineCount)
        throw new ExError(INVALID_RANGE);
      if (command.name === "move") moveLines(editor, line1, line2, dest);
      else copyLines(editor, line1, line2, dest);
      editor.beginlineSol();
      break;
    }
    case "substitute":
    case "&":
    case "~": {
      const name = command.name === "substitute" ? "s" : command.name;
      return substitute(editor, { name, args, line1, line2 }).next;
    }
    case "global":
    case "vglobal":
      runGlobal(
        editor,
        command.name === "global" && !bang,
        args,
        { line1, line2 },
        normal,
      );
      break;
    case "normal":
      if (args === "") throw new ExError("E471: Argument required");
      normal(editor, textToKeys(args), addresses > 0 ? { line1, line2 } : null);
      break;
    case "print":
      print(editor, line2);
      break;
    case "nohlsearch":
      editor.search = { ...editor.search, noHlsearch: true };
      break;
  }
  if (prints) printLine(editor, editor.cursor.line + 1);
  return parsed.next;
}

/**
 * Neovim's `do_cmdline` for one line: runs its commands until one fails.
 * Returns whether all went well.
 */
export function runExLine(
  editor: Editor,
  line: string,
  normal: RunNormalKeys,
): boolean {
  const errors = editor.errors;
  let rest: string | null = line;
  while (rest !== null && editor.errors === errors) {
    try {
      rest = runOne(editor, rest, normal);
    } catch (error) {
      if (!(error instanceof ExError)) throw error;
      if (error.text !== null) editor.emsg(error.text);
      return false;
    }
  }
  return editor.errors === errors;
}

/** The `:s` on the line being typed, with the range it works on, or null. */
export function typedSubstitute(
  editor: Editor,
  text: string,
): { line1: number; line2: number; args: string } | null {
  const start = skipColons(text, 0);
  const range = typedRange(editor, text.slice(start));
  if (range === null) return null;
  const parsed = parseCommand(text, skipColons(text, start + range.next));
  if (parsed?.command.name !== "substitute" || !hasPattern(parsed.args))
    return null;
  const line1 = Math.min(range.line1, range.line2);
  const line2 = Math.max(range.line1, range.line2);
  if (isInvalid(editor, line1, line2)) return null;
  return {
    line1: Math.max(line1, 1),
    line2: Math.max(line2, 1),
    args: parsed.args,
  };
}

/** The pattern being typed for `:s`, `:g` or `:v`, and where it applies. */
export interface TypedPattern {
  /** The pattern as typed, where a backslash may keep the delimiter. */
  readonly raw: string;
  readonly delim: string;
  /** The pattern, "" for the last one used (`:s//`). */
  readonly text: string;
  /** The lines it is looked for on, 1-based, or null for the whole text. */
  readonly range: { readonly first: number; readonly last: number } | null;
}

/**
 * Neovim's `empty_pattern`: true for a pattern that matches anywhere, as
 * `foo\|` does while its second half is still to be typed.
 */
export function matchesEverything(pattern: string): boolean {
  const rest = pattern.replace(/(?:\\[mMvVcCZ])+$/, "");
  return rest === "" || rest.endsWith("\\|");
}

/** Neovim's `do_incsearch_highlighting` for a `:` line. */
export function typedPattern(
  editor: Editor,
  text: string,
): TypedPattern | null {
  const start = skipColons(text, 0);
  const at = skipRange(text, start);
  const name = /^[a-zA-Z]+/.exec(text.slice(at))?.[0] ?? "";
  if (name === "") return null;
  const isSub = "substitute".startsWith(name);
  if (!isSub && !"global".startsWith(name) && !"vglobal".startsWith(name))
    return null;
  let p = at + name.length;
  if (name.startsWith("g") && text[p] === "!") p++;
  p = skipWhite(text, p);
  if (p >= text.length) return null;
  const delim = String.fromCodePoint(text.codePointAt(p) ?? 0);
  const rest = text.slice(p + delim.length);
  const { end, pattern } = skipRegexp(rest, delim);
  const closed = rest.startsWith(delim, end);
  if (end === 0 ? !closed : matchesEverything(pattern)) return null;
  const range = typedRange(editor, text.slice(start));
  const here = editor.cursor.line + 1;
  return {
    raw: rest.slice(0, end),
    delim,
    text: pattern,
    range:
      range !== null && range.addresses > 0
        ? {
            first: Math.min(range.line1, range.line2),
            last: Math.max(range.line1, range.line2),
          }
        : isSub
          ? { first: here, last: here }
          : null,
  };
}
