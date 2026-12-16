/**
 * Operators and the edit commands built on them, ported from Neovim's
 * `ops.c` and `change.c`: `do_pending_operator` and the `op_*` functions,
 * `do_join`, `do_put` and `do_addsub`. Names follow Neovim's so the two can
 * be read side by side.
 */
import type { Editor } from "./editor";
import { startInsert } from "./insert";
import type { Key } from "./keys";
import { dec, inc, type Pos } from "./motions";
import { putRegister, setRegister, shiftDeleteRegisters } from "./registers";
import type { Register } from "./state";
import {
  charAt,
  indentLength,
  indentWidth,
  isWhite,
  lastCol,
  makeIndent,
  nextCol,
  prevCol,
} from "./text";

export type Operator = "d" | "c" | "y" | "g~" | "gu" | "gU" | ">" | "<";

/** Neovim's `oparg_T`: the operator and the region a motion gave it. */
export interface OpArg {
  /** The pending operator, or null when a motion runs on its own. */
  op: Operator | null;
  motionType: "char" | "line";
  inclusive: boolean;
  /** Deletes always go to `"1` (`%`, `(`, `)`, `{`, `}`). */
  useRegOne: boolean;
  /** Keep an exclusive end in column 0 (Neovim's `CA_NO_ADJ_OP_END`). */
  noAdjOpEnd: boolean;
  /** The region is a Visual selection (matchit's `%` makes one). */
  isVisual: boolean;
  start: Pos;
  end: Pos;
  lineCount: number;
  empty: boolean;
  endAdjusted: boolean;
}

export function newOpArg(op: Operator | null, cursor: Pos): OpArg {
  return {
    op,
    motionType: "char",
    inclusive: false,
    useRegOne: false,
    noAdjOpEnd: false,
    isVisual: false,
    start: { ...cursor },
    end: { ...cursor },
    lineCount: 1,
    empty: false,
    endAdjusted: false,
  };
}

function isBefore(a: Pos, b: Pos): boolean {
  return a.line < b.line || (a.line === b.line && a.col < b.col);
}

function samePos(a: Pos, b: Pos): boolean {
  return a.line === b.line && a.col === b.col;
}

/** Neovim's `inindent(extra)` for the cursor line. */
function inIndent(editor: Editor, extra: number): boolean {
  return indentLength(editor.text) >= editor.cursor.col + extra;
}

/** The column just after the region's last character on line `line`. */
function endExclusive(editor: Editor, oap: OpArg): number {
  const text = editor.lines[oap.end.line] ?? "";
  const col = oap.inclusive ? nextCol(text, oap.end.col) : oap.end.col;
  return Math.min(col, text.length);
}

/**
 * Neovim's `do_pending_operator` for an operator and the motion or text
 * object that was just run: orders the region, applies the exclusive and
 * linewise rules, and runs the operator. `oldCol` is the desired column when
 * the command started, and `redo` the keys `.` repeats it with.
 */
export function doPendingOperator(
  editor: Editor,
  oap: OpArg,
  oldCol: number,
  redo: readonly Key[],
): void {
  const cursor = editor.cursor;
  if (isBefore(oap.start, cursor)) {
    oap.end = { ...cursor };
    cursor.line = oap.start.line;
    cursor.col = oap.start.col;
  } else {
    oap.end = { ...oap.start };
    oap.start = { ...cursor };
  }
  oap.lineCount = oap.end.line - oap.start.line + 1;

  if (oap.isVisual) {
    // A charwise Visual area includes its last character. One that ends on
    // an empty line includes the line break instead.
    oap.inclusive = true;
    oap.motionType = "char";
    if (charAt(editor.lines[oap.end.line] ?? "", oap.end.col) === "") {
      oap.inclusive = false;
      if (
        oap.op !== "<" &&
        oap.op !== ">" &&
        oap.end.line < editor.lineCount - 1
      ) {
        oap.end = { line: oap.end.line + 1, col: 0 };
        oap.lineCount++;
      }
    }
  }

  editor.setCurswant = true;
  oap.empty =
    oap.motionType !== "line" &&
    (!oap.inclusive ||
      (oap.op === "y" &&
        charAt(editor.lines[oap.end.line] ?? "", oap.end.col) === "")) &&
    samePos(oap.start, oap.end);

  // An exclusive motion that ends in column 0 of a later line stops at the
  // end of the line before, and becomes linewise when it started in the
  // indent (`:help exclusive`).
  oap.endAdjusted = false;
  if (
    oap.motionType === "char" &&
    !oap.inclusive &&
    !oap.noAdjOpEnd &&
    oap.end.col === 0 &&
    !oap.isVisual &&
    oap.lineCount > 1
  ) {
    oap.endAdjusted = true;
    oap.lineCount--;
    oap.end.line--;
    if (inIndent(editor, 0)) {
      oap.motionType = "line";
    } else {
      const text = editor.lines[oap.end.line] ?? "";
      oap.end.col = text.length;
      if (oap.end.col > 0) {
        oap.end.col = lastCol(text);
        oap.inclusive = true;
      }
    }
  }

  // Every change can be repeated with `.`; a yank cannot.
  if (oap.op !== "y" && oap.op !== null) editor.redo = redo;

  switch (oap.op) {
    case "<":
    case ">":
      opShift(editor, oap);
      break;
    case "d":
      opDelete(editor, oap);
      break;
    case "y":
      opYank(editor, oap);
      editor.checkCursor();
      break;
    case "c":
      opChange(editor, oap, redo);
      break;
    case "g~":
    case "gu":
    case "gU":
      opTilde(editor, oap);
      editor.checkCursor();
      break;
    case null:
      break;
  }

  // With 'nostartofline' a linewise shift or delete goes back to the column
  // the command started in.
  if (
    oap.motionType === "line" &&
    !oap.endAdjusted &&
    (oap.op === "<" || oap.op === ">" || oap.op === "d")
  ) {
    editor.curswant = oldCol;
    editor.coladvance(oldCol);
  }
}

/** The text `oap` covers, as Neovim's `op_yank_reg` copies it. */
function yankRegion(editor: Editor, oap: OpArg): Register {
  let linewise = oap.motionType === "line";
  let endLine = oap.end.line;
  if (
    oap.motionType === "char" &&
    oap.start.col === 0 &&
    !oap.inclusive &&
    !oap.isVisual &&
    oap.end.col === 0 &&
    oap.lineCount > 1
  ) {
    linewise = true;
    endLine--;
  }
  const lines: string[] = [];
  for (let line = oap.start.line; line <= endLine; line++) {
    const text = editor.lines[line] ?? "";
    if (linewise) {
      lines.push(text);
      continue;
    }
    const startCol = line === oap.start.line ? oap.start.col : 0;
    const endCol =
      line === oap.end.line ? endExclusive(editor, oap) : text.length;
    lines.push(startCol > endCol ? "" : text.slice(startCol, endCol));
  }
  return { linewise, lines };
}

/** `y`: Neovim's `op_yank`. */
function opYank(editor: Editor, oap: OpArg): void {
  setRegister(editor, "0", yankRegion(editor, oap));
}

/**
 * Neovim's `del_lines`: deletes `count` lines from the cursor line, saving
 * them for undo first when `undo` is set.
 */
export function delLines(editor: Editor, count: number, undo: boolean): void {
  const first = editor.cursor.line;
  if (count <= 0) return;
  if (undo) editor.uSaveDel(first + 1, count);
  if (!editor.emptyBuffer)
    editor.deleteLines(first, Math.min(count, editor.lineCount - first));
  editor.cursor.col = 0;
  editor.cursor.line = Math.min(editor.cursor.line, editor.lineCount - 1);
}

/**
 * Neovim's `del_bytes` with the cursor as start: deletes up to column
 * `end`. When that removes the end of the line, `fixpos` keeps the cursor on
 * the new last character.
 */
function delChars(editor: Editor, end: number, fixpos: boolean): void {
  const text = editor.text;
  const col = editor.cursor.col;
  if (col >= text.length || end <= col) return;
  if (end >= text.length && col > 0 && fixpos)
    editor.cursor.col = prevCol(text, col);
  editor.setText(text.slice(0, col) + text.slice(Math.min(end, text.length)));
}

/** Neovim's `truncate_line`: deletes from the cursor to the end of the line. */
function truncateLine(editor: Editor, fixpos: boolean): void {
  const col = editor.cursor.col;
  editor.setText(editor.text.slice(0, col));
  if (fixpos && col > 0) editor.cursor.col = prevCol(editor.text, col);
}

/**
 * `d` (and the delete half of `c`): Neovim's `op_delete`. Returns true when
 * a linewise change kept the indent for insert mode to remove if nothing is
 * typed (Neovim's `did_ai`).
 */
function opDelete(editor: Editor, oap: OpArg): boolean {
  if (editor.emptyBuffer) return false;
  if (oap.empty) {
    editor.uSaveCursor();
    return false;
  }
  const cursor = editor.cursor;

  // A charwise delete over several lines that leaves only blanks after the
  // region, and starts in the indent, deletes whole lines.
  if (
    oap.motionType === "char" &&
    !oap.isVisual &&
    oap.lineCount > 1 &&
    oap.op === "d"
  ) {
    const text = editor.lines[oap.end.line] ?? "";
    let col = oap.end.col;
    if (col < text.length && oap.inclusive) col = nextCol(text, col);
    while (isWhite(text.charAt(col))) col++;
    if (col >= text.length && inIndent(editor, 0)) oap.motionType = "line";
  }

  // Deleting within an empty line does nothing.
  if (
    oap.motionType !== "line" &&
    oap.lineCount === 1 &&
    oap.op === "d" &&
    (editor.lines[oap.start.line] ?? "") === ""
  ) {
    return false;
  }

  if (oap.motionType === "line" || oap.lineCount > 1 || oap.useRegOne) {
    const region = yankRegion(editor, oap);
    shiftDeleteRegisters(editor);
    setRegister(editor, "1", region);
  }
  if (oap.motionType !== "line" && oap.lineCount === 1)
    setRegister(editor, "-", yankRegion(editor, oap));

  if (oap.motionType === "line") {
    if (oap.op === "c") {
      if (oap.lineCount > 1) {
        const line = cursor.line;
        cursor.line++;
        delLines(editor, oap.lineCount - 1, true);
        cursor.line = line;
      }
      editor.uSaveCursor();
      // 'autoindent' keeps the indent; leaving insert mode without typing
      // removes it again.
      editor.beginlineWhite(false);
      truncateLine(editor, false);
      return true;
    }
    delLines(editor, oap.lineCount, true);
    editor.beginlineWhite(true);
    return false;
  }

  if (oap.lineCount === 1) {
    editor.uSaveCursor();
    delChars(editor, endExclusive(editor, oap), true);
    return false;
  }

  const lnum = cursor.line + 1;
  const endCol = endExclusive(editor, oap);
  editor.uSave(lnum - 1, lnum + oap.lineCount);
  truncateLine(editor, true);
  const curpos = { ...cursor };
  cursor.line++;
  delLines(editor, oap.lineCount - 2, false);
  cursor.col = 0;
  delChars(editor, endCol, true);
  cursor.line = curpos.line;
  cursor.col = curpos.col;
  doJoin(editor, 2, false, false, false);
  return false;
}

/** `c`: Neovim's `op_change`, which deletes and then starts insert mode. */
function opChange(editor: Editor, oap: OpArg, redo: readonly Key[]): void {
  const l = oap.motionType === "line" ? 0 : oap.start.col;
  let didAutoindent = false;
  if (editor.emptyBuffer) editor.uSaveCursor();
  else didAutoindent = opDelete(editor, oap);
  if (l > editor.cursor.col && editor.text !== "")
    editor.cursor.col = nextCol(editor.text, editor.cursor.col);
  startInsert(editor, "c", 1, redo, didAutoindent);
}

/** Simple uppercase of one code point, or the code point itself. */
function toUpper(cp: string): string {
  const code = cp.codePointAt(0) ?? 0;
  if (code < 0x80) return cp >= "a" && cp <= "z" ? cp.toUpperCase() : cp;
  const upper = cp.toUpperCase();
  return Array.from(upper).length === 1 ? upper : cp;
}

/** Simple lowercase of one code point, or the code point itself. */
function toLower(cp: string): string {
  const code = cp.codePointAt(0) ?? 0;
  if (code < 0x80) return cp >= "A" && cp <= "Z" ? cp.toLowerCase() : cp;
  if (code === 0x130) return "i";
  const lower = cp.toLowerCase();
  return Array.from(lower).length === 1 ? lower : cp;
}

/**
 * Neovim's `swapchar`: the case change `op` makes to the character `ch`.
 * Only the base character changes; composing characters stay.
 */
export function swapCase(op: "g~" | "gu" | "gU", ch: string): string {
  const base = String.fromCodePoint(ch.codePointAt(0) ?? 0);
  const rest = ch.slice(base.length);
  const upper = toUpper(base);
  if (upper !== base) return op === "gu" ? ch : upper + rest;
  const lower = toLower(base);
  if (lower !== base) return op === "gU" ? ch : lower + rest;
  return ch;
}

/** Changes the case of one character in place (Neovim's `swapchar`). */
function swapCharAt(editor: Editor, op: "g~" | "gu" | "gU", pos: Pos): void {
  const text = editor.lines[pos.line] ?? "";
  const ch = charAt(text, pos.col);
  const swapped = swapCase(op, ch);
  if (swapped !== ch) {
    editor.setText(
      text.slice(0, pos.col) + swapped + text.slice(pos.col + ch.length),
      pos.line,
    );
  }
}

/**
 * Neovim's `swapchars`: changes the case of the characters in the next
 * `length` code units from `pos`, moving `pos` past them, possibly onto the
 * next line.
 */
function swapSpan(
  editor: Editor,
  op: "g~" | "gu" | "gU",
  pos: Pos,
  length: number,
): void {
  for (let todo = length; todo > 0; todo--) {
    const ch = charAt(editor.lines[pos.line] ?? "", pos.col);
    if (ch.length > 0) todo -= ch.length - 1;
    swapCharAt(editor, op, pos);
    if (inc(editor.lines, pos) === -1) break;
  }
}

/**
 * `g~`, `gu` and `gU`: Neovim's `op_tilde`. An empty exclusive region at
 * the start of a line steps back onto the previous line, so the loop then
 * runs over the whole start line, exactly as in Neovim.
 */
function opTilde(editor: Editor, oap: OpArg): void {
  const op = oap.op === "gu" || oap.op === "gU" ? oap.op : "g~";
  const lines = editor.lines;
  editor.uSave(oap.start.line, oap.end.line + 2);
  const pos = { ...oap.start };
  const end = { ...oap.end };
  if (oap.motionType === "line") {
    pos.col = 0;
    end.col = (lines[end.line] ?? "").length;
    if (end.col > 0) end.col--;
  } else if (!oap.inclusive) {
    dec(lines, end);
  }
  if (pos.line === end.line) {
    swapSpan(editor, op, pos, end.col - pos.col + 1);
    return;
  }
  for (;;) {
    const length =
      pos.line === end.line
        ? end.col + 1
        : (lines[pos.line] ?? "").length - pos.col;
    swapSpan(editor, op, pos, length);
    if (!isBefore(pos, end) || inc(lines, pos) === -1) break;
  }
}

/**
 * `~` without an operator: Neovim's `n_swapchar`. Changes the case of
 * `count` characters and moves past them, stopping at the end of the line.
 */
export function swapChars(editor: Editor, count: number): boolean {
  if (editor.text === "") return false;
  editor.uSaveCursor();
  const cursor = editor.cursor;
  for (let n = count; n > 0; n--) {
    const text = editor.text;
    const ch = charAt(text, cursor.col);
    const swapped = swapCase("g~", ch);
    if (swapped !== ch) {
      editor.setText(
        text.slice(0, cursor.col) +
          swapped +
          text.slice(cursor.col + ch.length),
      );
    }
    cursor.col = nextCol(editor.text, cursor.col);
    if (cursor.col >= editor.text.length) break;
  }
  editor.checkCursor();
  editor.setCurswant = true;
  return true;
}

/** `>` and `<`: Neovim's `op_shift` with `shift_line`, no 'shiftround'. */
function opShift(editor: Editor, oap: OpArg): void {
  const { tabstop, shiftwidth, expandtab } = editor.options;
  editor.uSave(oap.start.line, oap.end.line + 2);
  for (let line = oap.start.line; line <= oap.end.line; line++) {
    const text = editor.lines[line] ?? "";
    if (text === "") continue;
    const width = indentWidth(text, tabstop);
    const shifted =
      oap.op === "<" ? Math.max(width - shiftwidth, 0) : width + shiftwidth;
    const updated =
      makeIndent(shifted, tabstop, expandtab) + text.slice(indentLength(text));
    if (updated !== text) editor.setText(updated, line);
  }
  editor.cursor.line = oap.start.line;
  editor.beginlineSol();
}

/** One part of the default 'comments' option, parsed. */
interface CommentPart {
  readonly flags: string;
  readonly text: string;
}

/** Neovim's default 'comments'. */
const COMMENTS: readonly CommentPart[] = [
  "s1:/*",
  "mb:*",
  "ex:*/",
  "://",
  "b:#",
  ":%",
  ":XCOMM",
  "n:>",
  "fb:-",
  "fb:•",
].map((part) => {
  const colon = part.indexOf(":");
  return { flags: part.slice(0, colon), text: part.slice(colon + 1) };
});

/**
 * Neovim's `get_leader_len`: the length of the comment leader `line` starts
 * with, white space before it included and after it too with
 * `includeSpace`, plus the part that matched. 0 when there is none.
 */
function leaderLength(
  line: string,
  includeSpace: boolean,
): { length: number; part: CommentPart | null } {
  let i = 0;
  while (isWhite(line.charAt(i))) i++;
  let result = 0;
  let first: CommentPart | null = null;
  let gotCom = false;
  while (i < line.length) {
    let found: CommentPart | null = null;
    let middleMatchLen = 0;
    let middlePart: CommentPart | null = null;
    for (const part of COMMENTS) {
      if (
        middleMatchLen !== 0 &&
        !part.flags.includes("m") &&
        !part.flags.includes("e")
      )
        break;
      if (gotCom && !part.flags.includes("n")) continue;
      if (!line.startsWith(part.text, i)) continue;
      const after = line.charAt(i + part.text.length);
      if (part.flags.includes("b") && after !== "" && !isWhite(after)) continue;
      if (part.flags.includes("m")) {
        if (middleMatchLen === 0) {
          middleMatchLen = part.text.length;
          middlePart = part;
        }
        continue;
      }
      if (middleMatchLen !== 0 && part.text.length > middleMatchLen)
        middleMatchLen = 0;
      if (middleMatchLen === 0) i += part.text.length;
      found = part;
      break;
    }
    if (middleMatchLen !== 0) {
      i += middleMatchLen;
      found = found ?? middlePart;
    }
    if (!found) break;
    if (!gotCom) first = found;
    result = i;
    while (isWhite(line.charAt(i))) i++;
    if (includeSpace) result = i;
    gotCom = true;
    if (!found.flags.includes("n")) break;
  }
  return { length: result, part: first };
}

/**
 * Neovim's `get_last_leader_offset`: the part of the last comment leader in
 * `line`, or null when there is none.
 */
function lastLeader(line: string): CommentPart | null {
  let result: CommentPart | null = null;
  let lowerBound = 0;
  for (let i = line.length - 1; i >= lowerBound; i--) {
    let found: CommentPart | null = null;
    for (const part of COMMENTS) {
      if (!line.startsWith(part.text, i)) continue;
      const after = line.charAt(i + part.text.length);
      if (part.flags.includes("b") && after !== "" && !isWhite(after)) continue;
      if (part.flags.includes("m") && !/^[ \t]*$/.test(line.slice(0, i)))
        continue;
      found = part;
      break;
    }
    if (!found) continue;
    result = found;
    if (found.flags.includes("n")) continue;
    lowerBound = i;
    // A leader that is the end of a longer one ("*" in "/*") belongs to it.
    for (const other of COMMENTS) {
      if (other === found || other.text === "") continue;
      const len2 = other.text.length;
      for (
        let off = Math.min(len2, i);
        off > 0 && off + found.text.length > len2;
      ) {
        off--;
        if (other.text.slice(off) === found.text.slice(0, len2 - off))
          lowerBound = Math.min(lowerBound, i - off);
      }
    }
  }
  return result;
}

/** True when a part's flags end a comment (`e`) before any `:`. */
function endsComment(part: CommentPart): boolean {
  return part.flags.includes("e");
}

/**
 * Neovim's `skip_comment`: whether `line` ends inside a comment, and with
 * `process` the line with its comment leader skipped.
 */
function skipComment(
  line: string,
  process: boolean,
  includeSpace: boolean,
): { rest: string; isComment: boolean } {
  const last = lastLeader(line);
  const isComment = last !== null && !endsComment(last);
  if (!process) return { rest: line, isComment };
  const { length, part } = leaderLength(line, includeSpace);
  if (length === 0 || !part || endsComment(part))
    return { rest: line, isComment };
  return { rest: line.slice(length), isComment };
}

/**
 * Neovim's `do_join`: joins `count` lines from the cursor line. With
 * `insertSpace` (`J`) leading white space is removed and a space put
 * between the parts; `useFormatOptions` removes comment leaders ('fo' `j`).
 */
export function doJoin(
  editor: Editor,
  count: number,
  insertSpace: boolean,
  saveUndo: boolean,
  useFormatOptions: boolean,
): void {
  const first = editor.cursor.line;
  if (saveUndo) editor.uSave(first, first + 1 + count);
  const parts: string[] = [];
  const spaces: number[] = [];
  let endcurr1 = "";
  let sumsize = 0;
  let prevWasComment = false;
  for (let t = 0; t < count; t++) {
    let curr = editor.lines[first + t] ?? "";
    spaces.push(0);
    if (useFormatOptions) {
      const skipped = skipComment(curr, t > 0 && prevWasComment, insertSpace);
      curr = skipped.rest;
      prevWasComment = skipped.isComment;
    }
    if (insertSpace && t > 0) {
      curr = curr.slice(indentLength(curr));
      if (
        curr !== "" &&
        curr[0] !== ")" &&
        sumsize !== 0 &&
        endcurr1 !== "\t"
      ) {
        if (endcurr1 !== " ") spaces[t] = 1;
      }
    }
    parts.push(curr);
    sumsize += curr.length + (spaces[t] ?? 0);
    endcurr1 = "";
    if (insertSpace && curr.length > 0) endcurr1 = charAt(curr, lastCol(curr));
  }
  const joined = parts
    .map((part, t) => " ".repeat(spaces[t] ?? 0) + part)
    .join("");
  const last = parts[count - 1] ?? "";
  const col = joined.length - last.length - (spaces[count - 1] ?? 0);
  editor.setText(joined, first);
  editor.cursor.line = first + 1;
  delLines(editor, count - 1, false);
  editor.cursor.line = first;
  editor.cursor.col = col;
  editor.checkCursor();
  editor.setCurswant = true;
}

/**
 * `p` and `P`: Neovim's `do_put` for the unnamed register. An empty register
 * is an error, which flushes keys waiting to be replayed.
 */
export function doPut(editor: Editor, forward: boolean, count: number): void {
  const cursor = editor.cursor;
  editor.uSave(cursor.line + 1, cursor.line + 2);
  const register = putRegister(editor);
  if (!register || register.lines.length === 0) {
    editor.beepFlush();
    return;
  }
  const y = register.lines;
  const ySize = y.length;
  if (register.linewise) {
    let lnum = cursor.line + 1;
    if (forward) lnum++;
    const empty = editor.lineCount === 1 && editor.text === "";
    if (empty) editor.uSave(0, 2);
    else editor.uSave(lnum - 1, lnum);
    // Lines go after 1-based line `lnum - 1`, which is index `lnum - 1`.
    const inserted: string[] = [];
    for (let n = 0; n < count; n++) inserted.push(...y);
    editor.insertLines(lnum - 1, inserted);
    cursor.line = lnum - 1;
    cursor.col = 0;
    editor.beginlineWhite(true);
  } else {
    editor.uSaveCursor();
    let col = cursor.col;
    const first = y[0] ?? "";
    if (forward && editor.gchar() !== "") {
      col = nextCol(editor.text, col);
      if (first.length > 0) cursor.col = col;
    }
    if (ySize === 1) {
      if (first.length > 0) {
        const text = editor.text;
        const put = first.repeat(count);
        editor.setText(text.slice(0, col) + put + text.slice(col));
        cursor.col = prevCol(editor.text, col + put.length);
      }
    } else {
      const lastPart = y[ySize - 1] ?? "";
      const newCursor = { ...cursor };
      const lnum = cursor.line;
      for (let n = 0; n < count; n++) {
        const text = editor.lines[lnum] ?? "";
        editor.insertLines(lnum + 1, [lastPart + text.slice(col)]);
        editor.setText(text.slice(0, col) + first, lnum);
        editor.insertLines(lnum + 1, y.slice(1, ySize - 1));
      }
      cursor.line = newCursor.line;
      cursor.col = newCursor.col;
    }
  }
  editor.setCurswant = true;
  const len = editor.text.length;
  if (cursor.col > len) cursor.col = len;
  // Neovim's `adjust_cursor_eol`.
  if (cursor.col > 0 && editor.gchar() === "")
    cursor.col = prevCol(editor.text, cursor.col);
}

const isDigit = (c: string): boolean => c >= "0" && c <= "9";
const isBinDigit = (c: string): boolean => c === "0" || c === "1";
const isHexDigit = (c: string): boolean => /^[0-9a-fA-F]$/.test(c);
const MAX_U64 = (1n << 64n) - 1n;

/**
 * Neovim's `vim_str2nr` for 'nrformats' `bin,hex`: the number at the start
 * of `text`, its prefix (`x`, `X`, `b`, `B`, or "" for decimal) and how many
 * characters it takes, a leading `-` included.
 */
function parseNumber(text: string): {
  value: bigint;
  prefix: string;
  length: number;
  overflow: boolean;
} {
  let i = text.startsWith("-") ? 1 : 0;
  let prefix = "";
  let base = 10n;
  let isDigitOf = isDigit;
  if (text[i] === "0" && text[i + 1] !== "8" && text[i + 1] !== "9") {
    const pre = text[i + 1] ?? "";
    if ((pre === "x" || pre === "X") && isHexDigit(text[i + 2] ?? "")) {
      prefix = pre;
      base = 16n;
      isDigitOf = isHexDigit;
      i += 2;
    } else if ((pre === "b" || pre === "B") && isBinDigit(text[i + 2] ?? "")) {
      prefix = pre;
      base = 2n;
      isDigitOf = isBinDigit;
      i += 2;
    }
  }
  let value = 0n;
  let overflow = false;
  for (; i < text.length && isDigitOf(text[i] ?? ""); i++) {
    const digit = BigInt(Number.parseInt(text[i] ?? "0", 16));
    const next = value * base + digit;
    if (next > MAX_U64) {
      value = MAX_U64;
      overflow = true;
    } else if (!overflow) {
      value = next;
    }
  }
  return { value, prefix, length: i, overflow };
}

/**
 * `<C-a>` and `<C-x>`: Neovim's `do_addsub` outside Visual mode, with the
 * default 'nrformats' (`bin,hex`). Adds `amount` to the number at or after
 * the cursor. Returns false when there is no number (a beep).
 */
export function addSub(
  editor: Editor,
  subtract: boolean,
  amount: number,
): boolean {
  editor.uSaveCursor();
  const cursor = editor.cursor;
  const text = editor.text;
  const at = (i: number): string => text[i] ?? "";
  let col = cursor.col;
  if (col >= text.length) return true;

  while (col > 0 && isBinDigit(at(col))) col = prevCol(text, col);
  while (col > 0 && isHexDigit(at(col))) col = prevCol(text, col);
  const hexStart = (c: number): boolean =>
    c > 0 &&
    (at(c) === "X" || at(c) === "x") &&
    at(c - 1) === "0" &&
    isHexDigit(at(c + 1));
  const binStart = (c: number): boolean =>
    c > 0 &&
    (at(c) === "B" || at(c) === "b") &&
    at(c - 1) === "0" &&
    isBinDigit(at(c + 1));
  if (!hexStart(col)) {
    // Binary and hexadecimal overlap: scan again for a decimal number.
    col = cursor.col;
    while (col > 0 && isDigit(at(col))) col = prevCol(text, col);
  }
  if (hexStart(col) || binStart(col)) {
    col = prevCol(text, col);
  } else {
    col = cursor.col;
    while (col < text.length && !isDigit(at(col))) col++;
    while (col > 0 && isDigit(at(col - 1))) col--;
  }
  const firstDigit = at(col);
  if (!isDigit(firstDigit)) {
    editor.beepFlush();
    return false;
  }

  let negative = false;
  if (col > 0 && at(col - 1) === "-") {
    col--;
    negative = true;
  }
  const parsed = parseNumber(text.slice(col));
  let length = parsed.length;
  if (parsed.prefix && negative) {
    col++;
    length--;
    negative = false;
  }
  const sub = subtract !== negative;
  const old = parsed.value;
  let n = old;
  if (!parsed.overflow) {
    n = sub ? (n - BigInt(amount)) & MAX_U64 : (n + BigInt(amount)) & MAX_U64;
  }
  if (!parsed.prefix) {
    if (sub) {
      if (n > old) {
        n = (1n + (n ^ MAX_U64)) & MAX_U64;
        negative = !negative;
      }
    } else if (n < old) {
      n = n ^ MAX_U64;
      negative = !negative;
    }
    if (n === 0n) negative = false;
  }

  // The deleted text decides whether hexadecimal digits are uppercase.
  const deleted = text.slice(col, col + length);
  let hexUpper = false;
  for (const c of deleted)
    if (/[a-zA-Z]/.test(c)) hexUpper = c === c.toUpperCase();
  if (deleted.startsWith("-")) length--;

  let head = negative ? "-" : "";
  if (parsed.prefix) {
    head += "0" + parsed.prefix;
    length -= 2;
  }
  let digits: string;
  if (parsed.prefix === "b" || parsed.prefix === "B") digits = n.toString(2);
  else if (parsed.prefix === "") digits = n.toString(10);
  else digits = hexUpper ? n.toString(16).toUpperCase() : n.toString(16);
  // A number with leading zeros keeps its width.
  if (firstDigit === "0") digits = digits.padStart(length, "0");
  const number = head + digits;
  editor.setText(
    text.slice(0, col) + number + text.slice(col + deleted.length),
  );
  cursor.col = col + number.length - 1;
  editor.setCurswant = true;
  return true;
}

/**
 * `r{char}` with a count: Neovim's `nv_replace` for an ordinary character.
 * Returns false when fewer than `count` characters are left on the line.
 */
export function replaceChars(
  editor: Editor,
  ch: string,
  count: number,
): boolean {
  const cursor = editor.cursor;
  const text = editor.text;
  let end = cursor.col;
  for (let n = 0; n < count; n++) {
    if (end >= text.length) return false;
    end = nextCol(text, end);
  }
  editor.uSaveCursor();
  editor.setText(
    text.slice(0, cursor.col) + ch.repeat(count) + text.slice(end),
  );
  cursor.col = prevCol(editor.text, cursor.col + ch.length * count);
  editor.setCurswant = true;
  return true;
}
