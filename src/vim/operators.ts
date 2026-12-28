/**
 * Operators and the edit commands built on them, ported from Neovim's
 * `ops.c` and `change.c`: `do_pending_operator` and the `op_*` functions,
 * `do_join`, `do_put` and `do_addsub`. Names follow Neovim's so the two can
 * be read side by side.
 */
import {
  blockPrep,
  blockRegister,
  replaceBlock,
  shiftBlock,
  type BlockArea,
} from "./block";
import { opComment } from "./comment";
import { MAXCOL, type Editor } from "./editor";
import { startInsert } from "./insert";
import type { Key } from "./keys";
import type { Operator } from "./commands";
import { dec, inc, isBefore, samePos, type Pos } from "./motions";
import { deleteInto, putRegister, yankInto } from "./registers";
import { reachesLineEnds } from "./selection";
import type {
  BlockInsert,
  Position,
  Register,
  VisualMode,
  VisualSize,
} from "./state";
import {
  colForByte,
  byteLength,
  charAt,
  charWidth,
  colForVcol,
  cursorVcol,
  indentLength,
  indentWidth,
  isWhite,
  lastCol,
  lineWidth,
  makeIndent,
  nextCol,
  prevCol,
  vcolSpan,
} from "./text";

/** The operators that only work on a Visual selection. */
export type VisualOperator = "J" | "gJ" | "r" | "I" | "A" | "<C-a>" | "<C-x>";

/** A Visual selection an operator works on. */
export interface VisualRegion {
  /** How the operator treats it: `D` takes whole lines, for example. */
  mode: VisualMode;
  /** How it was selected, which `gv` selects again. */
  readonly selected: VisualMode;
  /** The count typed before the operator, 0 for none. */
  count0: number;
  /** The character `r` puts everywhere. */
  readonly char?: string;
  /** `g<C-a>`: every number changes by more than the one before. */
  sequential: boolean;
}

export function newVisualRegion(selected: VisualMode): VisualRegion {
  return {
    mode: selected,
    selected,
    count0: 0,
    sequential: false,
  };
}

/** Neovim's `oparg_T`: the operator and the region a motion gave it. */
export interface OpArg {
  /**
   * The pending operator, or null when a motion runs on its own. What `g@`
   * does with its region is up to the caller.
   */
  op: Operator | VisualOperator | "g@" | null;
  /** The register typed after `"`, or null for none. */
  regname: string | null;
  motionType: "char" | "line" | "block";
  inclusive: boolean;
  /** Deletes always go to `"1` (`%`, `(`, `)`, `{`, `}`). */
  useRegOne: boolean;
  /** Keep an exclusive end in column 0 (Neovim's `CA_NO_ADJ_OP_END`). */
  noAdjOpEnd: boolean;
  /**
   * The region is a Visual selection from `start` to the cursor (matchit's
   * `%` makes one too).
   */
  visual: VisualRegion | null;
  start: Pos;
  end: Pos;
  /** The columns a block covers. */
  startVcol: number;
  endVcol: number;
  /** A block that reaches the end of every line. */
  toLineEnd: boolean;
  lineCount: number;
  empty: boolean;
  endAdjusted: boolean;
}

export function newOpArg(op: OpArg["op"], cursor: Pos): OpArg {
  return {
    op,
    regname: null,
    motionType: "char",
    inclusive: false,
    useRegOne: false,
    noAdjOpEnd: false,
    visual: null,
    start: { ...cursor },
    end: { ...cursor },
    startVcol: 0,
    endVcol: 0,
    toLineEnd: false,
    lineCount: 1,
    empty: false,
    endAdjusted: false,
  };
}

/** Neovim's `op_on_lines`: the operator works on whole lines. */
function onLines(op: OpArg["op"]): boolean {
  return op === "<" || op === ">" || op === "J" || op === "gJ";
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

/** Neovim's `MAXCOL`, a 32-bit integer that arithmetic can overflow. */
const INT_MAX = 0x7fffffff;

/**
 * The start of Neovim's `do_pending_operator` in Visual mode: `oap.start` is
 * where the selection started and the cursor is its other end. `.` selects
 * as much text as the change it repeats did.
 */
function visualStart(editor: Editor, oap: OpArg, visual: VisualRegion): void {
  const cursor = editor.cursor;
  const redo = editor.visual.redo;
  if (!editor.redoingVisual || !redo) {
    editor.saveArea(visual.selected, oap.start, cursor, editor.curswant);
    if (visual.mode === "visual-line") oap.start.col = 0;
    return;
  }
  // Neovim still has the column it computed in normal mode.
  const vcol = cursorVcol(
    editor.text,
    cursor.col,
    editor.options.tabstop,
    false,
  );
  cursor.line = Math.min(
    cursor.line + redo.lineCount - 1,
    editor.lineCount - 1,
  );
  visual.mode = redo.mode;
  if (redo.mode === "visual") {
    if (redo.lineCount > 1) {
      editor.curswant = redo.vcol;
    } else {
      const wanted = vcol + Math.min(redo.vcol, INT_MAX) - 1;
      // Repeating `v$` overflows past the first column, as in Neovim.
      editor.curswant = wanted > INT_MAX ? wanted - 2 ** 32 : wanted;
    }
    editor.coladvance(editor.curswant);
  } else if (redo.vcol === MAXCOL) {
    editor.curswant = MAXCOL;
    editor.coladvance(MAXCOL);
  }
  visual.count0 = redo.count0;
  visual.sequential = redo.sequential;
}

/** Neovim's `get_op_vcol`: the columns and the corners of a block. */
function blockCorners(editor: Editor, oap: OpArg): void {
  const { tabstop } = editor.options;
  const cursor = editor.cursor;
  const span = (pos: Pos): { start: number; end: number } =>
    vcolSpan(editor.lines[pos.line] ?? "", pos.col, tabstop);
  oap.motionType = "block";
  const start = span(oap.start);
  oap.startVcol = start.start;
  oap.endVcol = start.end;
  if (!editor.redoingVisual) {
    const end = span(oap.end);
    oap.startVcol = Math.min(oap.startVcol, end.start);
    oap.endVcol = Math.max(oap.endVcol, end.end);
  }
  oap.toLineEnd = reachesLineEnds("visual-block", editor);
  if (oap.toLineEnd) {
    // After `$` the block reaches the end of its longest line.
    oap.endVcol = 0;
    for (let line = oap.start.line; line <= oap.end.line; line++) {
      const width = lineWidth(editor.lines[line] ?? "", tabstop);
      oap.endVcol = Math.max(oap.endVcol, width);
    }
  } else if (editor.redoingVisual && editor.visual.redo) {
    oap.endVcol = oap.startVcol + editor.visual.redo.vcol - 1;
  }
  cursor.line = oap.end.line;
  editor.coladvance(oap.endVcol);
  oap.end = { ...cursor };
  cursor.line = oap.start.line;
  editor.coladvance(oap.startVcol);
  oap.start = { ...cursor };
}

/**
 * The size of the selection, for `.` and `1v` to use again. Also fills in
 * the columns of a region that is not a block.
 */
function visualSize(editor: Editor, oap: OpArg, mode: VisualMode): VisualSize {
  const { tabstop } = editor.options;
  const size = { mode, lineCount: oap.lineCount };
  const block = mode === "visual-block";
  const toLineEnd = block ? oap.toLineEnd : editor.curswant === MAXCOL;
  if (toLineEnd) return { ...size, vcol: MAXCOL };
  if (!block) {
    const end = editor.lines[oap.end.line] ?? "";
    oap.endVcol = vcolSpan(end, oap.end.col, tabstop).end;
  }
  if (!block && oap.lineCount > 1) return { ...size, vcol: oap.endVcol };
  if (!block) {
    const start = editor.lines[oap.start.line] ?? "";
    oap.startVcol = vcolSpan(start, oap.start.col, tabstop).start;
  }
  return { ...size, vcol: oap.endVcol - oap.startVcol + 1 };
}

/** Turns the ordered Visual selection into the region to operate on. */
function visualArea(editor: Editor, oap: OpArg, visual: VisualRegion): void {
  oap.startVcol = editor.visual.startVcol;
  oap.endVcol = editor.visual.endVcol;
  if (visual.mode === "visual-block") blockCorners(editor, oap);
  if (!editor.redoingVisual) {
    const size = visualSize(editor, oap, visual.mode);
    editor.visual.size = size;
    if (oap.op !== "y" && oap.op !== null) {
      const { count0, sequential } = visual;
      editor.visual.redo = { ...size, count0, sequential };
    }
  }
  editor.visual.startVcol = oap.startVcol;
  editor.visual.endVcol = oap.endVcol;

  oap.inclusive = true;
  if (visual.mode === "visual-line") {
    oap.motionType = "line";
  } else if (visual.mode === "visual") {
    // A charwise area includes its last character. One that ends on the end
    // of a line includes the line break instead.
    oap.motionType = "char";
    if (charAt(editor.lines[oap.end.line] ?? "", oap.end.col) === "") {
      oap.inclusive = false;
      if (!onLines(oap.op) && oap.end.line < editor.lineCount - 1) {
        oap.end = { line: oap.end.line + 1, col: 0 };
        oap.lineCount++;
      }
    }
  }
  editor.redoingVisual = false;
  editor.visual.anchor = null;
  editor.mode = "normal";
}

/**
 * Neovim's `do_pending_operator` for an operator and the motion, text object
 * or selection it works on: orders the region, applies the exclusive and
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
  const visual = oap.visual;
  if (visual) visualStart(editor, oap, visual);
  if (isBefore(oap.start, cursor)) {
    oap.end = { ...cursor };
    cursor.line = oap.start.line;
    cursor.col = oap.start.col;
    editor.tab = null;
  } else {
    oap.end = { ...oap.start };
    oap.start = { ...cursor };
  }
  oap.lineCount = oap.end.line - oap.start.line + 1;
  if (visual) visualArea(editor, oap, visual);
  const count1 = Math.max(visual?.count0 ?? 0, 1);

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
    !visual &&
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
      opShift(editor, oap, count1);
      break;
    case "J":
    case "gJ": {
      const count = Math.max(oap.lineCount, 2);
      if (cursor.line + count > editor.lineCount) editor.beepFlush();
      else doJoin(editor, count, oap.op === "J", true, true);
      break;
    }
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
    case "I":
    case "A":
      opInsert(editor, oap, oap.op, count1, redo);
      break;
    case "r":
      opReplace(editor, oap, visual?.char ?? "");
      break;
    case "<C-a>":
    case "<C-x>":
      opAddSub(editor, oap, oap.op === "<C-x>", count1);
      editor.checkCursor();
      break;
    case "gc":
      if (!opComment(editor, oap)) editor.beepFlush();
      break;
    case "g@":
    case null:
      break;
  }

  // With 'nostartofline' a linewise shift or delete goes back to the column
  // the command started in.
  if (
    !editor.options.startofline &&
    oap.motionType === "line" &&
    !oap.endAdjusted &&
    (oap.op === "<" || oap.op === ">" || oap.op === "d")
  ) {
    editor.curswant = oldCol;
    editor.coladvance(oldCol);
  }
}

/** The columns and operator of a block region. */
function blockArea(oap: OpArg): BlockArea {
  const { op, startVcol, endVcol } = oap;
  return { op, startVcol, endVcol };
}

/** The text `oap` covers, as Neovim's `op_yank_reg` copies it. */
function yankRegion(editor: Editor, oap: OpArg): Register {
  if (oap.motionType === "block") {
    const count = oap.end.line - oap.start.line + 1;
    return blockRegister(
      editor,
      blockArea(oap),
      oap.start.line,
      count,
      oap.toLineEnd,
    );
  }
  let linewise = oap.motionType === "line";
  let endLine = oap.end.line;
  if (
    oap.motionType === "char" &&
    oap.start.col === 0 &&
    !oap.inclusive &&
    !oap.visual &&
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
  return { type: linewise ? "line" : "char", lines };
}

/** `y`: Neovim's `op_yank`. */
function opYank(editor: Editor, oap: OpArg): void {
  yankInto(editor, oap.regname, yankRegion(editor, oap));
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
export function opDelete(editor: Editor, oap: OpArg): boolean {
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
    !oap.visual &&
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

  deleteInto(
    editor,
    oap.regname,
    () => yankRegion(editor, oap),
    oap.motionType === "line" || oap.lineCount > 1 || oap.useRegOne,
    oap.motionType !== "line" && oap.lineCount === 1,
  );

  if (oap.motionType === "block") {
    editor.uSave(oap.start.line, oap.end.line + 2);
    for (let line = cursor.line; line <= oap.end.line; line++) {
      const bd = blockPrep(editor, blockArea(oap), line, true);
      if (bd.textlen === 0) continue;
      if (line === cursor.line) cursor.col = bd.textcol + bd.startspaces;
      const text = editor.lines[line] ?? "";
      // A character the block cuts in two leaves spaces for its other part.
      editor.setText(
        text.slice(0, bd.textcol) +
          " ".repeat(bd.startspaces + bd.endspaces) +
          text.slice(bd.textcol + bd.textlen),
        line,
      );
    }
    editor.checkCursor();
    return false;
  }

  if (oap.motionType === "line") {
    if (oap.op === "c") {
      if (oap.lineCount > 1) {
        const { line, col } = editor.inBytes(cursor);
        // Undo goes back to the same byte column on the next line, which may
        // not be a column of that line.
        const saved = { line: line + 1, col };
        editor.uSaveDel(line + 2, oap.lineCount - 1, saved);
        cursor.line++;
        delLines(editor, oap.lineCount - 1, false);
        cursor.line = line;
      }
      editor.uSaveCursor();
      // 'autoindent' keeps the indent; leaving insert mode without typing
      // removes it again.
      const keepIndent = editor.options.autoindent;
      if (keepIndent) editor.beginlineWhite(false);
      else {
        editor.cursor.col = 0;
        editor.setCurswant = true;
      }
      truncateLine(editor, false);
      return keepIndent;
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
  const block: BlockInsert | null =
    oap.motionType === "block" && oap.start.line !== oap.end.line
      ? {
          ...blockInsertArea(oap),
          command: "c",
          textcol: editor.cursor.col,
          textlen: 0,
          toLineEnd: false,
          preTextlen: editor.text.length,
          indentLength: indentLength(editor.text),
          indentWidth: indentWidth(editor.text, editor.options.tabstop),
          cursor: { ...editor.cursor },
        }
      : null;
  startInsert(editor, "c", 1, redo, didAutoindent, block);
}

/** The corners and columns of a block, for an insert on all its lines. */
function blockInsertArea(
  oap: OpArg,
): Pick<BlockInsert, "start" | "end" | "startVcol" | "endVcol"> {
  return {
    start: { ...oap.start },
    end: { ...oap.end },
    startVcol: oap.startVcol,
    endVcol: oap.endVcol,
  };
}

/**
 * `I` and `A` on a selection: Neovim's `op_insert` up to starting insert
 * mode. Leaving it copies the text to the block's other lines.
 */
function opInsert(
  editor: Editor,
  oap: OpArg,
  command: "I" | "A",
  count1: number,
  redo: readonly Key[],
): void {
  const cursor = editor.cursor;
  cursor.line = oap.start.line;
  if (oap.motionType !== "block") {
    if (command === "A") {
      cursor.line = oap.end.line;
      cursor.col = oap.end.col;
      editor.checkCursor();
      if (editor.text !== "" && oap.startVcol !== oap.endVcol)
        inc(editor.lines, cursor);
    }
    startInsert(editor, "c", count1, redo);
    return;
  }
  const { toLineEnd } = oap;
  const bd = blockPrep(editor, blockArea(oap), oap.start.line, true);
  const before = editor.text;
  let { textlen } = bd;
  let preTextlen = before.length - bd.textcol;
  if (command === "A") {
    preTextlen -= textlen;
    editor.setCurswant = true;
    cursor.col = Math.max(
      cursor.col,
      Math.min(bd.textcol + textlen, before.length),
    );
    if (bd.isShort && !toLineEnd) {
      // The first line ends inside the block: pad it.
      editor.uSaveCursor();
      const col = cursor.col;
      editor.setText(
        before.slice(0, col) + " ".repeat(bd.endspaces) + before.slice(col),
      );
      cursor.col += bd.endspaces;
      textlen += bd.endspaces;
    }
  }
  startInsert(editor, "c", count1, redo, false, {
    ...blockInsertArea(oap),
    command,
    textcol: bd.textcol,
    textlen,
    toLineEnd,
    preTextlen,
    indentLength: indentLength(before),
    indentWidth: indentWidth(before, editor.options.tabstop),
    cursor: { ...cursor },
  });
}

/**
 * `r{char}` on a selection: Neovim's `op_replace`. Every character becomes
 * `ch`, but line breaks stay.
 */
function opReplace(editor: Editor, oap: OpArg, ch: string): void {
  if (editor.emptyBuffer || oap.empty) return;
  const cursor = editor.cursor;
  const end = oap.end;
  const endChar = charAt(editor.lines[end.line] ?? "", end.col);
  if (oap.inclusive && endChar !== "") end.col += endChar.length - 1;
  editor.uSave(oap.start.line, end.line + 2);
  if (oap.motionType === "block") {
    replaceBlock(editor, blockArea(oap), oap.end.line, ch);
  } else {
    if (oap.motionType === "line") {
      oap.start.col = 0;
      cursor.col = 0;
      end.col = Math.max((editor.lines[end.line] ?? "").length - 1, 0);
    } else if (!oap.inclusive) {
      dec(editor.lines, end);
    }
    while (!isBefore(end, cursor)) {
      const old = editor.gchar();
      if (old !== "") {
        const text = editor.text;
        if (cursor.line === end.line) end.col += ch.length - old.length;
        editor.setText(
          text.slice(0, cursor.col) + ch + text.slice(cursor.col + old.length),
        );
      }
      if (inc(editor.lines, cursor) === -1) break;
    }
  }
  cursor.line = oap.start.line;
  cursor.col = oap.start.col;
  editor.checkCursor();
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
  if (oap.motionType === "block") {
    for (let line = pos.line; line <= end.line; line++) {
      const bd = blockPrep(editor, blockArea(oap), line, false);
      swapSpan(editor, op, { line, col: bd.textcol }, bd.textlen);
    }
    return;
  }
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

/**
 * `>` and `<`: Neovim's `op_shift` with `shift_line` or `shift_block`, no
 * 'shiftround', shifting by `amount` times 'shiftwidth'.
 */
export function opShift(
  editor: Editor,
  oap: OpArg,
  amount: number,
  cursorTop = true,
): void {
  const { tabstop, shiftwidth, expandtab } = editor.options;
  const block = oap.motionType === "block";
  editor.uSave(oap.start.line, oap.end.line + 2);
  let lastByte = editor.inBytes(editor.cursor).col;
  for (let line = oap.start.line; line <= oap.end.line; line++) {
    const text = editor.lines[line] ?? "";
    if (text === "") {
      lastByte = 0;
      continue;
    }
    if (block) {
      shiftBlock(editor, blockArea(oap), line, amount);
      continue;
    }
    const width = indentWidth(text, tabstop);
    const by = shiftwidth * amount;
    const shifted = oap.op === "<" ? Math.max(width - by, 0) : width + by;
    const updated =
      makeIndent(shifted, tabstop, expandtab) + text.slice(indentLength(text));
    if (updated === text) continue;
    editor.setText(updated, line);
    lastByte = indentLength(updated);
  }
  if (!cursorTop) {
    // `:>` leaves the cursor on the last line, in the column after the last
    // indent it changed. That is past the end of a line of only blanks.
    // A column further out becomes 0 (Neovim's `mb_adjust_cursor`).
    const text = editor.lines[oap.end.line] ?? "";
    const col = lastByte > byteLength(text) ? 0 : colForByte(text, lastByte);
    editor.cursor = { line: oap.end.line, col };
    return;
  }
  editor.cursor.line = oap.start.line;
  // After a block the cursor keeps its column, even on the end of a line that
  // got shorter (a tab instead of spaces), but not past it.
  if (!block) editor.beginlineSol();
  else if (editor.cursor.col > editor.text.length) editor.checkCursor();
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
 * between the parts (two after a sentence with 'joinspaces');
 * `useFormatOptions` removes comment leaders when 'formatoptions' has `j`.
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
  const removed: number[] = [];
  let endcurr1 = "";
  let endcurr2 = "";
  let sumsize = 0;
  let prevWasComment = false;
  const removeComments =
    useFormatOptions && editor.options.formatoptions.includes("j");
  for (let t = 0; t < count; t++) {
    const whole = editor.lines[first + t] ?? "";
    let curr = whole;
    spaces.push(0);
    if (removeComments) {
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
        // No space after a line that ends in one.
        let n = 0;
        if (endcurr1 === " ") endcurr1 = endcurr2;
        else n++;
        // 'joinspaces' adds one after the end of a sentence.
        if (
          editor.options.joinspaces &&
          (endcurr1 === "." || endcurr1 === "?" || endcurr1 === "!")
        )
          n++;
        spaces[t] = n;
      }
    }
    parts.push(curr);
    removed.push(whole.length - curr.length - (spaces[t] ?? 0));
    sumsize += curr.length + (spaces[t] ?? 0);
    endcurr1 = "";
    endcurr2 = "";
    if (insertSpace && curr.length > 0) {
      const end = lastCol(curr);
      endcurr1 = charAt(curr, end);
      if (end > 0) endcurr2 = charAt(curr, prevCol(curr, end));
    }
  }
  const joined = parts
    .map((part, t) => " ".repeat(spaces[t] ?? 0) + part)
    .join("");
  const last = parts[count - 1] ?? "";
  const col = joined.length - last.length - (spaces[count - 1] ?? 0);
  // Marks in the joined lines move along with the text.
  let offset = byteLength(joined);
  for (let t = count - 1; t >= 0; t--) {
    const gone = removed[t] ?? 0;
    offset -= byteLength(parts[t] ?? "") + (spaces[t] ?? 0);
    editor.moveMarks(first + t, 0, -t, offset - gone, gone);
  }
  // Neovim's `changed_lines` starts the change after the last part.
  editor.setText(joined, first, last.length);
  editor.cursor.line = first + 1;
  delLines(editor, count - 1, false);
  editor.cursor.line = first;
  editor.cursor.col = col;
  editor.checkCursor();
  editor.setCurswant = true;
}

/** How a put that replaces a Visual selection works. */
export interface VisualPut {
  readonly mode: VisualMode;
  /** The register as it was before the selection was deleted. */
  readonly register: Register | undefined;
  /** Lines put over a block go below it (`p`), not above (`P`). */
  readonly below: boolean;
  /** Where the selection started. */
  readonly anchor: Position;
}

/** The first and last character a put added (Neovim's `'[` and `']`). */
interface PutArea {
  readonly start: Position;
  readonly end: Position;
}

/**
 * `p` and `P`: Neovim's `do_put` for the register `regname` (see
 * `putRegister`), or over a Visual selection that was just deleted. An empty
 * register is an error, which flushes keys waiting to be replayed.
 */
export function doPut(
  editor: Editor,
  forward: boolean,
  count: number,
  visual: VisualPut | null = null,
  regname: string | null = null,
): PutArea {
  const cursor = editor.cursor;
  editor.uSave(cursor.line + 1, cursor.line + 2);
  const register = visual ? visual.register : putRegister(editor, regname);
  if (!register || register.lines.length === 0) {
    editor.beepFlush();
    return { start: { ...cursor }, end: { ...cursor } };
  }
  let area: PutArea;
  if (register.type === "line" || visual?.mode === "visual-line")
    area = putLines(editor, register, forward, count, visual);
  else if (register.type === "block")
    area = putBlock(editor, register, forward, count);
  else area = putChars(editor, register.lines, forward, count, visual);
  editor.setCurswant = true;
  const len = editor.text.length;
  if (cursor.col > len) cursor.col = len;
  // Neovim's `adjust_cursor_eol`.
  if (cursor.col > 0 && editor.gchar() === "")
    cursor.col = prevCol(editor.text, cursor.col);
  return area;
}

/** Puts whole lines above or below the cursor line. */
function putLines(
  editor: Editor,
  register: Register,
  forward: boolean,
  count: number,
  visual: VisualPut | null,
): PutArea {
  const cursor = editor.cursor;
  if (register.type === "line" && visual?.mode === "visual") {
    // Over characters, the line is split to put the lines in between.
    editor.uSaveCursor();
    const text = editor.text;
    const col = forward ? nextCol(text, cursor.col) : cursor.col;
    editor.insertLines(cursor.line + 1, [text.slice(col)]);
    editor.setText(text.slice(0, col));
    forward = true;
  }
  const last = editor.visual.last;
  if (
    register.type === "line" &&
    visual?.mode === "visual-block" &&
    visual.below &&
    last
  ) {
    cursor.line = last.end.line;
    forward = true;
  }
  const lnum = cursor.line + (forward ? 2 : 1);
  const empty = editor.lineCount === 1 && editor.text === "";
  if (empty) editor.uSave(0, 2);
  else editor.uSave(lnum - 1, lnum);
  // Lines go after 1-based line `lnum - 1`, which is index `lnum - 1`.
  const inserted: string[] = [];
  for (let n = 0; n < count; n++) inserted.push(...register.lines);
  editor.insertLines(lnum - 1, inserted);
  cursor.line = lnum - 1;
  cursor.col = 0;
  editor.beginlineWhite(true);
  return {
    start: { line: lnum - 1, col: 0 },
    end: {
      line: lnum - 2 + inserted.length,
      col: lastCol(inserted.at(-1) ?? ""),
    },
  };
}

/** Puts characters before or after the cursor, over several lines or one. */
function putChars(
  editor: Editor,
  y: readonly string[],
  forward: boolean,
  count: number,
  visual: VisualPut | null,
): PutArea {
  const cursor = editor.cursor;
  editor.uSaveCursor();
  let col = cursor.col;
  const first = y[0] ?? "";
  if (forward && editor.gchar() !== "") {
    col = nextCol(editor.text, col);
    if (first.length > 0) cursor.col = col;
  }
  const start = { ...cursor };
  if (y.length > 1) {
    const lastPart = y[y.length - 1] ?? "";
    for (let n = 0; n < count; n++) {
      const text = editor.lines[start.line] ?? "";
      editor.insertLines(start.line + 1, [lastPart + text.slice(col)]);
      editor.setText(text.slice(0, col) + first, start.line);
      editor.insertLines(start.line + 1, y.slice(1, -1));
    }
    const line = start.line + (y.length - 1) * count;
    return { start, end: { line, col: lastCol(lastPart) } };
  }
  if (first.length === 0) return { start, end: start };
  const put = first.repeat(count);
  if (visual) putOnLines(editor, put, col, visual);
  const text = editor.text;
  editor.setText(text.slice(0, col) + put + text.slice(col));
  cursor.col = prevCol(editor.text, col + put.length);
  return { start, end: { ...cursor } };
}

/**
 * Text put over a block goes on every line of it, in the column it has on
 * the cursor line. Lines that end before that column are left alone.
 */
function putOnLines(
  editor: Editor,
  put: string,
  col: number,
  visual: VisualPut,
): void {
  const { tabstop } = editor.options;
  const { line } = editor.cursor;
  const last = editor.visual.last;
  const end = Math.max(last?.end.line ?? line, last?.start.line ?? line);
  if (end <= line) return;
  const vcol = cursorVcol(
    editor.text,
    col,
    tabstop,
    !isBefore(visual.anchor, { line, col }),
  );
  for (let n = line + 1; n <= end; n++) {
    const text = editor.lines[n] ?? "";
    const at = colForVcol(text, vcol, tabstop, true);
    // A column inside a tab or a wide character cannot take the text.
    if (vcolSpan(text, at, tabstop).start !== vcol) continue;
    editor.setText(text.slice(0, at) + put + text.slice(at), n);
  }
}

/** Puts a block next to the cursor, padding lines that are too short. */
function putBlock(
  editor: Editor,
  register: Extract<Register, { type: "block" }>,
  forward: boolean,
  count: number,
): PutArea {
  const { tabstop } = editor.options;
  const cursor = editor.cursor;
  const first = cursor.line;
  editor.uSave(
    first,
    Math.min(first + 2 + register.lines.length, editor.lineCount + 1),
  );
  const span = vcolSpan(editor.text, cursor.col, tabstop);
  let vcol = span.start;
  if (forward && editor.gchar() !== "") {
    cursor.col = nextCol(editor.text, cursor.col);
    vcol = span.end + 1;
  }
  let end: Position = { ...cursor };
  register.lines.forEach((put, i) => {
    const line = first + i;
    // Lines added past the end move no marks, not even stale ones there.
    if (line >= editor.lineCount)
      editor.insertLines(line, [""], Number.POSITIVE_INFINITY);
    const text = editor.lines[line] ?? "";
    let at = 0;
    let width = 0;
    let incr = 0;
    while (width < vcol && at < text.length) {
      incr = charWidth(charAt(text, at), width, tabstop);
      width += incr;
      at = nextCol(text, at);
    }
    const shortLine = width < vcol || (width === vcol && at >= text.length);
    let before = 0;
    let after = 0;
    let rest = at;
    if (width < vcol) {
      before = vcol - width;
    } else if (width > vcol) {
      // The column is inside a character. A tab becomes spaces around the
      // block, another character moves after it.
      after = width - vcol;
      before = incr - after;
      at = prevCol(text, at);
      rest = at;
      if (text.charAt(at) === "\t") rest = at + 1;
      else after = 0;
    }
    let used = 0;
    for (const ch of characters(put)) used += charWidth(ch, 0, tabstop);
    const padding = " ".repeat(Math.max(register.width + 1 - used, 0));
    // The block's own trailing spaces only matter with text after them.
    const block =
      " ".repeat(before) +
      (put + padding).repeat(count - 1) +
      put +
      (shortLine ? "" : padding) +
      " ".repeat(after);
    editor.setText(text.slice(0, at) + block + text.slice(rest), line);
    if (i === 0) cursor.col += before;
    end = { line, col: Math.max(at + block.length - 1, 0) };
  });
  return { start: { line: first, col: cursor.col }, end };
}

/** The characters of `text`, composing characters included in each. */
function characters(text: string): string[] {
  const result: string[] = [];
  for (let col = 0; col < text.length; col = nextCol(text, col))
    result.push(charAt(text, col));
  return result;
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
  if (!isDigit(at(col))) {
    editor.beepFlush();
    return false;
  }
  const negative = col > 0 && at(col - 1) === "-";
  const changed = changeNumber(text, col, subtract ? -amount : amount, {
    negative,
    visual: false,
    length: Infinity,
  });
  editor.setText(changed.text);
  cursor.col = changed.end - 1;
  editor.setCurswant = true;
  return true;
}

/** Where a number to add to was found. */
interface NumberSpot {
  /** A `-` stands before the number. */
  readonly negative: boolean;
  /** The number is in a Visual selection, where the `-` may be outside. */
  readonly visual: boolean;
  /** How many characters of the number may be used. */
  readonly length: number;
}

/**
 * The rest of Neovim's `do_addsub`: adds `by` to the number at `col` of
 * `text`. Returns the new text and the column after the number.
 */
function changeNumber(
  text: string,
  numberCol: number,
  by: number,
  spot: NumberSpot,
): { text: string; end: number } {
  let col = numberCol;
  const firstDigit = text.charAt(col);
  let negative = spot.negative;
  if (negative && !spot.visual) col--;
  const parsed = parseNumber(text.slice(col, col + spot.length));
  let length = parsed.length;
  if (parsed.prefix && negative) {
    // A leading `-` does not count for hexadecimal and binary numbers.
    col++;
    length--;
    negative = false;
  }
  const amount = BigInt(Math.abs(by));
  const sub = by < 0 !== negative;
  const old = parsed.value;
  let n = old;
  if (!parsed.overflow) n = (sub ? n - amount : n + amount) & MAX_U64;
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
  const signBefore = spot.visual && spot.negative;
  if (signBefore && !negative && col > 0) {
    // The number is no longer negative: the `-` before it goes too.
    col--;
    length++;
  }

  // The deleted text decides whether hexadecimal digits are uppercase.
  const deleted = text.slice(col, col + length);
  let hexUpper = false;
  for (const c of deleted)
    if (/[a-zA-Z]/.test(c)) hexUpper = c === c.toUpperCase();
  if (deleted.startsWith("-")) length--;

  let head = negative && !signBefore ? "-" : "";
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
  return {
    text: text.slice(0, col) + number + text.slice(col + deleted.length),
    end: col + number.length,
  };
}

/**
 * `<C-a>` and `<C-x>` on a selection: Neovim's `op_addsub`. Changes the
 * first number of every line. After `g` each change is `amount` more than
 * the one before.
 */
function opAddSub(
  editor: Editor,
  oap: OpArg,
  subtract: boolean,
  amount: number,
): void {
  const cursor = { ...editor.cursor };
  if (oap.motionType === "line") cursor.col = 0;
  const end = { ...oap.end };
  if (oap.motionType === "char" && !oap.inclusive) dec(editor.lines, end);
  editor.uSave(oap.start.line, oap.end.line + 2);
  let by = amount;
  for (let line = oap.start.line; line <= end.line; line++) {
    const text = editor.lines[line] ?? "";
    let col = 0;
    let length = text.length;
    if (oap.motionType === "block") {
      const bd = blockPrep(editor, blockArea(oap), line, false);
      col = bd.textcol;
      length = bd.textlen;
    } else if (oap.motionType === "char") {
      if (line === oap.start.line) {
        col = oap.start.col;
        length -= col;
      }
      if (line === end.line)
        length = Math.min(end.col, text.length - 1) - col + 1;
    }
    const changed = addSubIn(editor, oap, line, col, length, subtract, by);
    if (changed && oap.visual?.sequential) by += amount;
  }
  editor.cursor.line = cursor.line;
  editor.cursor.col = cursor.col;
}

/** Neovim's `do_addsub` in Visual mode, for `length` characters of a line. */
function addSubIn(
  editor: Editor,
  oap: OpArg,
  line: number,
  start: number,
  length: number,
  subtract: boolean,
  amount: number,
): boolean {
  const text = editor.lines[line] ?? "";
  if (start >= text.length) return false;
  let col = start;
  let left = length;
  while (col < text.length && left > 0 && !isDigit(text.charAt(col))) {
    const next = nextCol(text, col);
    left -= next - col;
    col = next;
  }
  if (left === 0) return false;
  if (!isDigit(text.charAt(col))) {
    editor.beepFlush();
    return false;
  }
  // Only the selected digits count, unless the selection reaches the end.
  const whole =
    oap.motionType === "line" || editor.visual.last?.curswant === MAXCOL;
  const changed = changeNumber(text, col, subtract ? -amount : amount, {
    negative: col > start && text.charAt(col - 1) === "-",
    visual: true,
    length: whole ? Infinity : left,
  });
  editor.setText(changed.text, line);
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
  // Neovim replaces each character in Replace mode, which pushes the old
  // ones onto the replace stack and leaves them there.
  const stack = [...editor.replaceStack];
  for (let col = cursor.col; col < end; col = nextCol(text, col))
    stack.push(null, charAt(text, col));
  editor.replaceStack = stack;
  editor.setText(
    text.slice(0, cursor.col) + ch.repeat(count) + text.slice(end),
  );
  cursor.col = prevCol(editor.text, cursor.col + ch.length * count);
  editor.setCurswant = true;
  return true;
}
