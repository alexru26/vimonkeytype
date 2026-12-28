/**
 * The nvim-surround plugin with its default settings, ported from its Lua
 * (`init.lua`, `config.lua`, `motions.lua`, `patterns.lua`, `utils.lua`):
 * `ys`, `yss`, `ds`, `cs` and Visual `S`.
 *
 * As in the plugin, each normal mode command is an operator (`g@`) whose
 * function `.` runs again with what was typed the first time. A command
 * that has its text waits in `SurroundState.prompt` for the key that says
 * which delimiters to use, which the plugin reads with `getcharstr()`. Tags
 * and function names are typed on the command line (`input()`).
 *
 * Left out: `i` (which asks for both delimiters) and finding function calls
 * with Tree-sitter. New lines are never indented, as in a buffer without an
 * indent expression. A tag or name that `:norm` leaves unfinished is
 * dropped, where Neovim asks for the rest.
 */
import { openCmdline } from "./cmdline";
import { SURROUND_REPEAT, charKey, keyChar } from "./commands";
import { MAXCOL, NO_SURROUND, Editor } from "./editor";
import type { Key } from "./keys";
import { decl, isBefore, type Pos } from "./motions";
import { doPendingOperator, newOpArg, type OpArg } from "./operators";
import { updateTopline } from "./screen";
import type { Selection } from "./selection";
import type {
  Delimiters,
  EditorState,
  Position,
  SurroundPrompt,
  SurroundState,
  VisualMode,
} from "./state";
import { byteLength, colForByte, lineWidth } from "./text";
import { selectObject } from "./textobjects";

/** What Lua's `%s` matches. */
const SPACE = " \\t\\n\\v\\f\\r";
const isSpace = (ch: string): boolean => /^[ \t\n\v\f\r]$/.test(ch);

/** Keys that stand for one or more others. */
const ALIASES: Readonly<Record<string, string>> = {
  a: ">",
  b: ")",
  B: "}",
  r: "]",
};
/** Keys that stand for the nearest of several, for `ds` and `cs`. */
const ALIAS_LISTS: Readonly<Record<string, readonly string[]>> = {
  q: ['"', "'", "`"],
  s: ["}", "]", ")", ">", '"', "'", "`"],
};

const PAIRS: Readonly<Record<string, readonly [string, string]>> = {
  "(": ["( ", " )"],
  ")": ["(", ")"],
  "{": ["{ ", " }"],
  "}": ["{", "}"],
  "<": ["< ", " >"],
  ">": ["<", ">"],
  "[": ["[ ", " ]"],
  "]": ["[", "]"],
};
const OBJECTS = new Set("(){}<>[]'\"`tT");

/** The delimiters each key matches in the text found for it. */
const PATTERNS = {
  /** An opening bracket also takes a blank next to each bracket. */
  open: /^()([^] ?)([^]*?)( ?[^])()$/u,
  /** The first and last character. */
  ends: /^()([^])([^]*?)([^])()$/u,
  /** The name in each tag, for `t`, and with its attributes for `T`. */
  element: new RegExp(`^(<)([^${SPACE}<>]*)([^]*?)([^/]*)(>)$`),
  attributes: /^(<)([^>]*)([^]*?)([^/]*)(>)$/,
  call: /^()([^]*?\()([^]*?)(\))()$/,
  callee: /^([^]*?)([A-Za-z0-9_]+)(\([^]*?\))()()$/,
} as const;

/** A piece of text. `end` is just after its last character. */
interface Span {
  readonly start: Position;
  readonly end: Position;
}

/** The left and right delimiter around some text. */
interface Pair {
  readonly left: Span;
  readonly right: Span;
}

const PROMPTS = {
  tag: "Enter the HTML tag: ",
  element: "Enter the HTML tag: ",
  function: "Enter the function name: ",
  "function-name": "Enter the function name: ",
} as const;

function alias(char: string): string {
  return ALIASES[char] ?? char;
}

function isControl(char: string): boolean {
  return /^[\0-\x1f\x7f]/.test(char);
}

function lineAt(editor: Editor, line: number): string {
  return editor.lines[line] ?? "";
}

function set(editor: Editor, change: Partial<SurroundState>): void {
  editor.surround = { ...editor.surround, ...change };
}

/**
 * Just after the character at `col` (`get_last_byte`). For the plugin it is
 * one code point, without the marks that combine with it.
 */
function charEnd(text: string, col: number): number {
  const wide = (text.codePointAt(col) ?? 0) > 0xffff;
  return Math.min(col + (wide ? 2 : 1), text.length);
}

/** The start of the character `col` is part of (`get_first_byte`). */
function charBegin(text: string, col: number): number {
  return (text.codePointAt(col - 1) ?? 0) > 0xffff ? col - 1 : col;
}

/** `nvim_win_set_cursor()`. */
function moveTo(editor: Editor, { line, col }: Position): void {
  editor.cursor.line = line;
  editor.cursor.col = col;
  editor.checkCursor();
  editor.setCurswant = true;
}

/** Leaves the cursor at `pos` once a surround is made, and shows it. */
function finishAt(editor: Editor, pos: Position): void {
  moveTo(editor, pos);
  updateTopline(editor);
}

/** `nvim_buf_set_text()`: puts `text` in the place of what `span` covers. */
function replaceText(
  editor: Editor,
  { start, end }: Span,
  text: readonly string[],
): void {
  const gone = end.line - start.line;
  // Marks on the lines it changes are deleted, as if it replaced them.
  editor.uSave(start.line, end.line + 2);
  const lines = [...text];
  lines[0] = lineAt(editor, start.line).slice(0, start.col) + (lines[0] ?? "");
  lines[lines.length - 1] += lineAt(editor, end.line).slice(end.col);
  editor.spliceLines(start.line, gone + 1, lines);
  editor.emptyBuffer = false;
  editor.adjustMarks(start.line, gone + 1, lines.length);
  editor.changedLine(start.line);
}

/** Inserts `text` before `pos`, or at the end of a shorter line. */
function insertText(
  editor: Editor,
  { line, col }: Position,
  text: readonly string[],
): void {
  const at = { line, col: Math.min(col, lineAt(editor, line).length) };
  replaceText(editor, { start: at, end: at }, text);
}

/** `text` with the delimiters of `count` surrounds, one in the other. */
function repeated(text: readonly string[], count: number): string[] {
  const all = [""];
  for (let n = 0; n < count; n++) {
    all[all.length - 1] += text[0] ?? "";
    all.push(...text.slice(1));
  }
  return all;
}

function repeatedPair({ left, right }: Delimiters, count: number): Delimiters {
  return { left: repeated(left, count), right: repeated(right, count) };
}

/** The delimiters on lines of their own, for a linewise selection. */
function onOwnLines({ left, right }: Delimiters): Delimiters {
  const last = left.length - 1;
  return {
    left: [...left.slice(0, last), trimEnd(left[last] ?? ""), ""],
    right: ["", trimStart(right[0] ?? ""), ...right.slice(1)],
  };
}

function trimEnd(text: string): string {
  let end = text.length;
  while (isSpace(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

function trimStart(text: string): string {
  return text.slice(leadingSpace(text));
}

function leadingSpace(text: string): number {
  let col = 0;
  while (isSpace(text.charAt(col))) col++;
  return col;
}

/** The marks `[` and `]` of an operator, on its first and last character. */
interface Marks {
  first: Pos;
  last: Pos;
}

/** The marks as Neovim's `op_function` sets them. */
function operatorMarks(editor: Editor, oap: OpArg): Marks {
  const last = { ...oap.end };
  if (oap.motionType !== "line" && !oap.inclusive) decl(editor.lines, last);
  return { first: { ...oap.start }, last };
}

/** `adjust_mark`: moves the marks off blanks, unless the line ends there. */
function skipBlanks(editor: Editor, { first, last }: Marks): void {
  const start = lineAt(editor, first.line);
  let col = first.col;
  while (isSpace(start.charAt(col))) col++;
  if (col < start.length) first.col = col;
  const end = lineAt(editor, last.line);
  col = last.col;
  while (isSpace(end.charAt(col))) col--;
  if (col >= 0 && col < end.length) last.col = charBegin(end, col);
}

/**
 * The marks `'<` and `'>`, which `set_operator_marks` reads and sets again.
 * `'<` is always the first of the two, and `'>` of whole lines is past the
 * end, where it cannot be set.
 */
function resetVisualMarks(editor: Editor): void {
  const { last } = editor.visual;
  if (!last) return;
  const swapped = isBefore(last.end, last.start);
  const low = swapped ? last.end : last.start;
  const high = swapped ? last.start : last.end;
  const lines = last.mode === "visual-line";
  const start = lines ? { ...low, col: 0 } : low;
  const valid = ({ line, col }: Position): boolean =>
    line < editor.lineCount && col < byteLength(lineAt(editor, line));
  editor.visual.last = {
    ...last,
    start: valid(start) ? start : last.start,
    end: !lines && valid(high) ? high : last.end,
  };
}

/**
 * `set_operator_marks`: the first and last character of the text object
 * `a{kind}`, from `g@a{kind}` with a function that does nothing. That is
 * then what `.` repeats, until the surround is made.
 */
function objectMarks(editor: Editor, kind: string): Marks | null {
  const cursor = { ...editor.cursor };
  const { flushed } = editor;
  set(editor, { callback: "none" });
  const oap = newOpArg("g@", cursor);
  let marks: Marks | null = null;
  if (selectObject(editor, oap, true, kind, 1)) {
    const redo = [SURROUND_REPEAT, "a", charKey(kind)];
    doPendingOperator(editor, oap, editor.curswant, redo);
    marks = operatorMarks(editor, oap);
    skipBlanks(editor, marks);
  }
  editor.flushed = flushed;
  editor.checkPcmark();
  moveTo(editor, cursor);
  resetVisualMarks(editor);
  return marks;
}

/** `searchpos({char}, "bcW")`: the nearest `char` at the cursor or before. */
function lookBehind(editor: Editor, char: string): Position | null {
  let { line } = editor.cursor;
  let col = lineAt(editor, line).lastIndexOf(char, editor.cursor.col);
  while (col < 0 && line > 0) {
    line--;
    col = lineAt(editor, line).lastIndexOf(char);
  }
  return col < 0 ? null : { line, col };
}

/**
 * The text object `a{kind}` around or after the cursor, or else the one
 * before it (`motions.get_selection`).
 */
function findObject(editor: Editor, kind: string): Span | null {
  const cursor = { ...editor.cursor };
  const span = ({ first, last }: Marks): Span | null => {
    if (isBefore(last, first)) return null;
    const text = lineAt(editor, last.line);
    // The marks cannot be past the line, so an empty line has no last
    // character.
    if (text === "") return null;
    return {
      start: first,
      end: { line: last.line, col: charEnd(text, last.col) },
    };
  };
  const marks = objectMarks(editor, kind);
  const found = marks && span(marks);
  if (found) return found;
  const before = lookBehind(editor, kind === "t" ? ">" : kind);
  // Quotes are only looked for on the cursor line.
  if (before && (!"'\"`".includes(kind) || before.line === cursor.line))
    moveTo(editor, before);
  const behind = objectMarks(editor, kind);
  moveTo(editor, cursor);
  return behind && span(behind);
}

/** Finds a match from an index of a text. `last` is its last character. */
type Finder = (
  text: string,
  from: number,
) => { readonly first: number; readonly last: number } | null;

/** The end of the brackets that open at `from` (Lua's `%b`), or -1. */
function balancedEnd(
  text: string,
  from: number,
  open: string,
  close: string,
): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === close) {
      if (--depth === 0) return i;
    } else if (ch === open) depth++;
  }
  return -1;
}

/** Lua's `c.-c`. */
function betweenTwo(char: string): Finder {
  return (text, from) => {
    const first = text.indexOf(char, from);
    if (first < 0) return null;
    const second = text.indexOf(char, first + char.length);
    return second < 0 ? null : { first, last: second + char.length - 1 };
  };
}

/** Lua's `[^=%s%(%){}]+%b()`: a function call. */
const findCall: Finder = (text, from) => {
  const name = new RegExp(`[^=${SPACE}(){}]+`, "g");
  name.lastIndex = from;
  for (;;) {
    const match = name.exec(text);
    if (!match) return null;
    if (text.charAt(name.lastIndex) !== "(") continue;
    const last = balancedEnd(text, name.lastIndex, "(", ")");
    if (last >= 0) return { first: match.index, last };
  }
};

/**
 * The match of a pattern around the cursor, or else after it, or else
 * before it (`patterns.get_selection`).
 */
function findPattern(editor: Editor, find: Finder): Span | null {
  const text = editor.lines.join("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of editor.lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const position = (index: number): Position => {
    let line = starts.length - 1;
    while (line > 0 && (starts[line] ?? 0) > index) line--;
    return { line, col: index - (starts[line] ?? 0) };
  };
  const span = (match: ReturnType<Finder>): Span | null =>
    match && { start: position(match.first), end: position(match.last + 1) };
  const cursor = (starts[editor.cursor.line] ?? 0) + editor.cursor.col;
  const after = find(text, cursor);
  // The first match on or above the cursor line, searched line by line.
  let before: ReturnType<Finder> = null;
  for (let line = editor.cursor.line; line >= 0; line--) {
    before = find(text, Math.max((starts[line] ?? 0) - 1, 0));
    if (before && before.first <= cursor) break;
  }
  if (!before) return span(after);
  let best: ReturnType<Finder> = null;
  for (let index = cursor; index >= before.first; index--) {
    const match = find(text, index);
    if (
      match &&
      (!best ||
        best.last === match.last ||
        (cursor < best.first && match.first < best.first) ||
        (best.last < cursor && best.last < match.last))
    )
      best = match;
  }
  if (best && best.last >= cursor) return span(best);
  return span(after ?? best);
}

/** The text a key finds, with its delimiters. */
function findSelection(editor: Editor, char: string): Span | null {
  if (OBJECTS.has(char)) return findObject(editor, char === "T" ? "t" : char);
  if (char === "f") return findPattern(editor, findCall);
  if (char === "i" || isControl(char)) return null;
  return findPattern(editor, betweenTwo(char));
}

/** Lua's `^(%b<>)().-(%b<>)()$`: whole tags, as lengths of the five parts. */
function tagParts(text: string): number[] | null {
  if (!text.startsWith("<")) return null;
  const left = balancedEnd(text, 0, "<", ">") + 1;
  if (left === 0) return null;
  for (
    let at = text.indexOf("<", left);
    at >= 0;
    at = text.indexOf("<", at + 1)
  ) {
    if (balancedEnd(text, at, "<", ">") === text.length - 1)
      return [0, left, at - left, text.length - at, 0];
  }
  return null;
}

function patternFor(char: string, changing: boolean): RegExp | null {
  switch (char) {
    case "(":
    case "{":
    case "<":
    case "[":
      return PATTERNS.open;
    case "t":
      return changing ? PATTERNS.element : null;
    case "T":
      return changing ? PATTERNS.attributes : null;
    case "f":
      return changing ? PATTERNS.callee : PATTERNS.call;
    default:
      return PATTERNS.ends;
  }
}

/** The delimiters a key deletes or changes (`patterns.get_selections`). */
function findPair(
  editor: Editor,
  char: string,
  changing: boolean,
): Pair | null {
  const found = findSelection(editor, char);
  if (!found) return null;
  const { start, end } = found;
  const lines = editor.lines.slice(start.line, end.line + 1);
  lines[lines.length - 1] = (lines[lines.length - 1] ?? "").slice(0, end.col);
  lines[0] = (lines[0] ?? "").slice(start.col);
  const text = lines.join("\n");
  const pattern = patternFor(char, changing);
  const parts = pattern
    ? pattern
        .exec(text)
        ?.slice(1)
        .map((part) => part.length)
    : tagParts(text);
  if (!parts) return null;
  const position = (index: number): Position => {
    const before = text.slice(0, index).split("\n");
    const last = before[before.length - 1] ?? "";
    return {
      line: start.line + before.length - 1,
      col: last.length + (before.length === 1 ? start.col : 0),
    };
  };
  const [before = 0, left = 0, between = 0, right = 0] = parts;
  const second = before + left + between;
  return {
    left: { start: position(before), end: position(before + left) },
    right: { start: position(second), end: position(second + right) },
  };
}

/** `comes_before`: `a` is not after `b`. */
function notAfter(a: Position, b: Position): boolean {
  return !isBefore(b, a);
}

/** `filter_selections_list`: the pair around the cursor or nearest to it. */
function nearest(cursor: Position, pairs: readonly Pair[]): Pair | null {
  const inside = ({ left, right }: Pair): boolean =>
    notAfter(left.start, cursor) && isBefore(cursor, right.end);
  let best: Pair | null = null;
  for (const pair of pairs) {
    best ??= pair;
    const better = inside(best)
      ? inside(pair) &&
        notAfter(best.left.start, pair.left.start) &&
        notAfter(pair.right.end, best.right.end)
      : notAfter(cursor, best.left.start)
        ? inside(pair) ||
          (notAfter(cursor, pair.left.start) &&
            notAfter(pair.left.start, best.left.start))
        : inside(pair) || notAfter(best.right.end, pair.right.end);
    if (better) best = pair;
  }
  return best;
}

/** `get_nearest_selections`: the delimiters the key `char` works on. */
function nearestPair(
  editor: Editor,
  char: string,
  changing: boolean,
): Pair | null {
  const cursor = { ...editor.cursor };
  const pairs: Pair[] = [];
  for (const c of ALIAS_LISTS[char] ?? [char]) {
    const pair = findPair(editor, c, changing);
    if (pair) pairs.push(pair);
    moveTo(editor, cursor);
  }
  return nearest(cursor, pairs);
}

/** The delimiters `char` adds, when no more has to be typed for them. */
function delimitersFor(char: string): Delimiters | null {
  if (char === "" || char === "i" || isControl(char)) return null;
  const [left, right] = PAIRS[char] ?? [char, char];
  return { left: [left], right: [right] };
}

/** What `char` asks for on the command line to add its delimiters. */
function inputFor(char: string): "tag" | "function" | null {
  if (char === "t" || char === "T") return "tag";
  return char === "f" ? "function" : null;
}

/** The delimiters made of the tag or function name typed. */
function delimitersFrom(
  input: NonNullable<SurroundPrompt["input"]>,
  text: string,
): Delimiters {
  if (input === "function") return { left: [`${text}(`], right: [")"] };
  if (input === "function-name") return { left: [text], right: [""] };
  const name = new RegExp(`^<?([^${SPACE}>]*)`).exec(text)?.[1] ?? "";
  const rest = new RegExp(`^<?[^${SPACE}>]*[${SPACE}]+([^]*?)>?$`).exec(text);
  const open = rest ? `${name} ${rest[1] ?? ""}` : name;
  return input === "element"
    ? { left: [open], right: [name] }
    : { left: [`<${open}>`], right: [`</${name}>`] };
}

/** Sets the function `.` runs, repeating `g@l` (`cache.set_callback`). */
function repeatWith(editor: Editor, callback: "delete" | "change"): void {
  set(editor, { callback });
  editor.redo = [SURROUND_REPEAT, "l"];
}

/** Opens the command line for a tag or a function name. */
function ask(
  editor: Editor,
  prompt: SurroundPrompt,
  input: NonNullable<SurroundPrompt["input"]>,
): void {
  set(editor, { prompt: { ...prompt, input } });
  openCmdline(editor, "@", 1, null, 0);
  if (editor.cmdline)
    editor.cmdline = { ...editor.cmdline, prompt: PROMPTS[input] };
}

/** `ys`, `ds` or `cs` was typed `count` times. */
export function startSurround(
  editor: Editor,
  kind: "normal" | "delete" | "change",
  count: number,
): void {
  set(editor, {
    callback: kind,
    [kind]: { ...NO_SURROUND[kind], count },
  });
}

/** The function of the operator `g@`, once its motion gave a region. */
export function surroundOperator(editor: Editor, oap: OpArg): void {
  switch (editor.surround.callback) {
    case "normal":
      normalCallback(editor, oap);
      break;
    case "delete":
      deleteCallback(editor);
      break;
    case "change":
      changeCallback(editor);
      break;
    case "none":
      break;
  }
}

/** `normal_callback`. */
function normalCallback(editor: Editor, oap: OpArg): void {
  const marks = operatorMarks(editor, oap);
  if (oap.motionType === "line") {
    const text = lineAt(editor, marks.last.line);
    if (lineAt(editor, marks.first.line) !== "") marks.first.col = 0;
    if (text !== "") marks.last.col = charBegin(text, text.length - 1);
  }
  skipBlanks(editor, marks);
  const prompt: SurroundPrompt = { kind: "add", ...marks };
  const { delimiters } = editor.surround.normal;
  if (delimiters) addAround(editor, prompt, delimiters);
  else set(editor, { prompt });
}

/** The second half of `normal_surround`. */
function addAround(
  editor: Editor,
  { first, last }: SurroundPrompt,
  delimiters: Delimiters,
): void {
  if (!first || !last) return;
  const { normal } = editor.surround;
  set(editor, { normal: { ...normal, delimiters } });
  const { left, right } = repeatedPair(delimiters, normal.count);
  const end = charEnd(lineAt(editor, last.line), last.col);
  insertText(editor, { line: last.line, col: end }, right);
  insertText(editor, first, left);
  finishAt(editor, first);
}

/** `delete_callback` and `delete_surround`. */
function deleteCallback(editor: Editor): void {
  const { count, char } = editor.surround.delete;
  if (char === null) {
    set(editor, { prompt: { kind: "delete" } });
    return;
  }
  for (let n = 0; n < count; n++) {
    const pair = nearestPair(editor, char, false);
    if (pair) {
      replaceText(editor, pair.right, [""]);
      replaceText(editor, pair.left, [""]);
      finishAt(editor, pair.left.start);
    }
    repeatWith(editor, "delete");
  }
}

/**
 * `change_callback`. `typed` is the key that finds the old delimiters, which
 * is only kept for `.` once the new ones are known too.
 */
function changeCallback(editor: Editor, typed?: string): void {
  const { count } = editor.surround.change;
  const char = typed ?? editor.surround.change.char;
  if (char === null) {
    set(editor, { prompt: { kind: "change" } });
    return;
  }
  for (let n = 0; n < count; n++) {
    if (!nearestPair(editor, char, true)) return;
    if (!editor.surround.change.delimiters) {
      const prompt = { kind: "replace", char } as const;
      const input = inputFor(char);
      set(editor, { prompt });
      if (input)
        ask(editor, prompt, input === "tag" ? "element" : "function-name");
      return;
    }
    changeSurround(editor, char);
  }
}

/** `change_surround`. */
function changeSurround(editor: Editor, char: string): void {
  const pair = nearestPair(editor, char, true);
  const { change } = editor.surround;
  if (pair && change.delimiters) {
    const left = [...change.delimiters.left];
    const right = [...change.delimiters.right];
    let { end } = pair.left;
    let { start } = pair.right;
    // Blanks next to the delimiters are not added, and removed after the
    // left one, when there are only blanks up to the end of the line.
    const opening = lineAt(editor, end.line);
    if (trimEnd(opening).length <= end.col) {
      left[left.length - 1] = trimEnd(left[left.length - 1] ?? "");
      end = { line: end.line, col: opening.length };
    }
    const indent = leadingSpace(lineAt(editor, start.line));
    if (indent >= start.col) {
      right[0] = trimStart(right[0] ?? "");
      start = { line: start.line, col: indent };
    }
    // The plugin trims the delimiters it keeps for `.` too.
    set(editor, { change: { ...change, delimiters: { left, right } } });
    replaceText(editor, { start, end: pair.right.end }, right);
    replaceText(editor, { start: pair.left.start, end }, left);
    finishAt(editor, pair.left.start);
  }
  repeatWith(editor, "change");
}

/**
 * `S` in Visual mode, which has just ended. `toLineEnd` is set when `$` was
 * used for the selection.
 */
export function surroundVisual(
  editor: Editor,
  mode: VisualMode,
  count: number,
  toLineEnd: boolean,
): void {
  const { last } = editor.visual;
  if (!last) return;
  const [low, high] = isBefore(last.end, last.start)
    ? [last.end, last.start]
    : [last.start, last.end];
  const position = ({ line, col }: Position): Position => ({
    line,
    col: colForByte(lineAt(editor, line), col),
  });
  const lines = mode === "visual-line";
  set(editor, {
    prompt: {
      kind: "add-visual",
      first: lines ? { line: low.line, col: 0 } : position(low),
      last: lines ? { line: high.line, col: MAXCOL } : position(high),
      mode,
      count,
      toLineEnd,
    },
  });
}

/** The rest of `visual_surround`, once the delimiters are known. */
function addAroundSelection(
  editor: Editor,
  { first, last, mode, count = 1, toLineEnd = false }: SurroundPrompt,
  delimiters: Delimiters,
): void {
  if (!first || !last) return;
  const cursor = editor.inBytes(first);
  const { left, right } = repeatedPair(
    mode === "visual-line" ? onOwnLines(delimiters) : delimiters,
    count,
  );
  if (mode === "visual-block") {
    const { tabstop } = editor.options;
    const width = (line: string, end: number): number =>
      lineWidth(line.slice(0, end), tabstop);
    const from = width(lineAt(editor, first.line), first.col) + 1;
    const to = width(lineAt(editor, last.line), last.col) + 1;
    for (let line = last.line; line >= first.line; line--) {
      const text = lineAt(editor, line);
      let end = text.length;
      if (!toLineEnd) {
        end = charEnd(text, 0);
        while (end < text.length && width(text, end) < Math.max(from, to))
          end = charEnd(text, end);
      }
      insertText(editor, { line, col: end }, right);
      let start = 0;
      while (start < text.length && width(text, start) + 1 < Math.min(from, to))
        start = charEnd(text, start);
      if (width(text, start) + 1 > Math.min(from, to))
        start = charBegin(text, start - 1);
      insertText(editor, { line, col: start }, left);
    }
  } else {
    const end = charEnd(lineAt(editor, last.line), last.col);
    insertText(editor, { line: last.line, col: end }, right);
    insertText(editor, first, left);
  }
  // A block may have added text before it.
  const text = lineAt(editor, cursor.line);
  finishAt(editor, { ...cursor, col: colForByte(text, cursor.col) });
}

/** Goes on with the delimiters a prompt was open for. */
function finish(
  editor: Editor,
  prompt: SurroundPrompt,
  delimiters: Delimiters | null,
): void {
  if (!delimiters) return;
  if (prompt.kind === "add") addAround(editor, prompt, delimiters);
  else if (prompt.kind === "add-visual")
    addAroundSelection(editor, prompt, delimiters);
  else if (prompt.char !== undefined) {
    const { change } = editor.surround;
    set(editor, { change: { ...change, char: prompt.char, delimiters } });
    changeCallback(editor);
  }
}

/** Handles the key a surround waits for. */
export function surroundKey(editor: Editor, key: Key): void {
  const { prompt } = editor.surround;
  if (!prompt) return;
  set(editor, { prompt: null });
  const char = key === "<Esc>" ? null : keyChar(key);
  // Without a character the command ends where its operator left the cursor.
  if (char === null) return;
  if (prompt.kind === "delete") {
    const { count } = editor.surround.delete;
    set(editor, { delete: { count, char: alias(char) } });
    deleteCallback(editor);
  } else if (prompt.kind === "change") {
    changeCallback(editor, alias(char));
  } else {
    const input = inputFor(char);
    if (input) ask(editor, prompt, input);
    else finish(editor, prompt, delimitersFor(alias(char)));
  }
}

/**
 * The text a surround that waits for a key or a name highlights: what it
 * goes around, or the delimiters it changes.
 */
export function surroundHighlights(state: EditorState): Selection[] {
  const { prompt } = state.surround;
  if (prompt?.first && prompt.last) {
    const { first, last, mode = "visual", toLineEnd = false } = prompt;
    return [{ mode, anchor: first, cursor: last, toLineEnd }];
  }
  if (prompt?.char === undefined) return [];
  const pair = nearestPair(new Editor(state), prompt.char, true);
  return [pair?.left, pair?.right].flatMap((span): Selection[] => {
    if (!span || !isBefore(span.start, span.end)) return [];
    const { line, col } = span.end;
    const text = state.lines[line] ?? "";
    return [
      {
        mode: "visual",
        anchor: span.start,
        cursor: { line, col: charBegin(text, Math.max(0, col - 1)) },
        toLineEnd: false,
      },
    ];
  });
}

/** Handles the text typed for a tag or function name, null when cancelled. */
export function surroundInput(editor: Editor, text: string | null): void {
  const { prompt } = editor.surround;
  if (!prompt?.input) return;
  set(editor, { prompt: null });
  finish(
    editor,
    prompt,
    text === null ? null : delimitersFrom(prompt.input, text),
  );
}
