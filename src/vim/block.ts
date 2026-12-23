/**
 * Blocks of text, as Visual block mode selects them: the part of each line
 * between two virtual columns. Ported from Neovim's `ops.c`, where a tab or a
 * wide character that the edge of a block cuts in two is replaced by spaces.
 */
import type { Operator } from "./commands";
import type { Editor } from "./editor";
import type { VisualOperator } from "./operators";
import type { BlockInsert, Position, Register } from "./state";
import {
  charAt,
  charStart,
  charWidth,
  colForByte,
  indentLength,
  indentWidth,
  isWhite,
  nextCol,
  vcolSpan,
} from "./text";

/** The columns of a block and the operator at work on it. */
export interface BlockArea {
  readonly op: Operator | VisualOperator | null;
  readonly startVcol: number;
  readonly endVcol: number;
}

/** Neovim's `struct block_def`: the part of one line inside a block. */
export interface BlockDef {
  /**
   * For a change, how many columns of a character cut by the block's left
   * (right) edge lie outside it. For a yank, how many lie inside.
   */
  startspaces: number;
  endspaces: number;
  /** The block's text, which holds the cut characters for a change only. */
  textcol: number;
  textlen: number;
  /** Where the text inside the block starts and ends. */
  startVcol: number;
  endVcol: number;
  /** The line ends before the block does. */
  isShort: boolean;
  /** Blanks just before the block: their columns and characters. */
  preWhitesp: number;
  preWhitespChars: number;
  /** The width of the characters at both edges. */
  startCharVcols: number;
  endCharVcols: number;
}

/**
 * Neovim's `block_prep`: finds the part of `line` inside the block. `isDel`
 * is set for operators that change the text, which take cut characters whole.
 */
export function blockPrep(
  editor: Editor,
  area: BlockArea,
  line: number,
  isDel: boolean,
): BlockDef {
  const { tabstop } = editor.options;
  const { op, startVcol, endVcol } = area;
  const text = editor.lines[line] ?? "";
  const bd: BlockDef = {
    startspaces: 0,
    endspaces: 0,
    textcol: 0,
    textlen: 0,
    startVcol: 0,
    endVcol: 0,
    isShort: false,
    preWhitesp: 0,
    preWhitespChars: 0,
    startCharVcols: 0,
    endCharVcols: 0,
  };
  let incr = 0;
  let vcol = 0;
  let col = 0;
  let prevStart = 0;
  while (vcol < startVcol && col < text.length) {
    const ch = charAt(text, col);
    incr = charWidth(ch, vcol, tabstop);
    vcol += incr;
    if (isWhite(ch)) {
      bd.preWhitesp += incr;
      bd.preWhitespChars++;
    } else {
      bd.preWhitesp = 0;
      bd.preWhitespChars = 0;
    }
    prevStart = col;
    col = nextCol(text, col);
  }
  let start = col;
  bd.startVcol = vcol;
  bd.startCharVcols = incr;
  if (vcol < startVcol) {
    // The line ends before the block starts.
    bd.endVcol = vcol;
    bd.isShort = true;
    if (!isDel || op === "A") bd.endspaces = endVcol - startVcol + 1;
    bd.textcol = start;
    return bd;
  }
  bd.startspaces = vcol - startVcol;
  if (isDel && bd.startspaces > 0)
    bd.startspaces = bd.startCharVcols - bd.startspaces;
  let end = start;
  bd.endVcol = vcol;
  if (vcol > endVcol) {
    // The block lies inside one character.
    const width = endVcol - startVcol + 1;
    if (op === "I") {
      bd.endspaces = bd.startCharVcols - bd.startspaces;
    } else if (op === "A") {
      bd.startspaces += width;
      bd.endspaces = bd.startCharVcols - bd.startspaces;
    } else {
      bd.startspaces = width;
      if (isDel && op !== "<") {
        bd.startspaces = bd.startCharVcols - (bd.startVcol - startVcol);
        bd.endspaces = bd.endVcol - endVcol - 1;
      }
    }
  } else {
    let prevEnd = end;
    while (vcol <= endVcol && end < text.length) {
      prevEnd = end;
      incr = charWidth(charAt(text, end), vcol, tabstop);
      vcol += incr;
      end = nextCol(text, end);
    }
    bd.endVcol = vcol;
    if (vcol <= endVcol && (!isDel || op === "A" || op === "r")) {
      bd.isShort = true;
      if (op === "A") bd.endspaces = endVcol - vcol + 1;
    } else if (vcol > endVcol) {
      bd.endspaces = vcol - endVcol - 1;
      if (!isDel && bd.endspaces > 0) {
        bd.endspaces = incr - bd.endspaces;
        if (end !== start) end = prevEnd;
      }
    }
  }
  bd.endCharVcols = incr;
  if (isDel && bd.startspaces > 0) start = prevStart;
  bd.textcol = start;
  bd.textlen = end - start;
  return bd;
}

/** The text of a block, as Neovim's `op_yank_reg` copies it. */
export function blockRegister(
  editor: Editor,
  area: BlockArea,
  line: number,
  count: number,
  toLineEnd: boolean,
): Register {
  let width = area.endVcol - area.startVcol;
  if (toLineEnd && width > 0) width--;
  const lines: string[] = [];
  for (let n = 0; n < count; n++) {
    const bd = blockPrep(editor, area, line + n, false);
    const text = editor.lines[line + n] ?? "";
    lines.push(
      " ".repeat(bd.startspaces) +
        text.slice(bd.textcol, bd.textcol + bd.textlen) +
        " ".repeat(bd.endspaces),
    );
  }
  return { type: "block", lines, width };
}

/**
 * The block part of Neovim's `op_replace`: fills the block from the cursor
 * line to `endLine` with `ch`. A line break splits every line at the block.
 */
export function replaceBlock(
  editor: Editor,
  area: BlockArea,
  endLine: number,
  ch: string,
): void {
  const breaks = ch === "\r" || ch === "\n";
  const wide = ch.charCodeAt(0) >= 0x80 && charWidth(ch, 0, 1) > 1;
  let last = endLine;
  for (let line = editor.cursor.line; line <= last; line++) {
    const bd = blockPrep(editor, area, line, true);
    if (bd.textlen === 0) continue;
    let count = area.endVcol - area.startVcol + 1;
    if (bd.isShort) count -= area.endVcol - bd.endVcol + 1;
    if (wide) {
      // A wide character fits half as often, which can leave a column over.
      if (count % 2 !== 0 && !bd.isShort) bd.endspaces++;
      count = Math.floor(count / 2);
    }
    const text = editor.lines[line] ?? "";
    const head = text.slice(0, bd.textcol) + " ".repeat(bd.startspaces);
    const rest = text.slice(bd.textcol + bd.textlen);
    if (breaks) {
      editor.setText(head, line);
      // Neovim's `op_replace` adjusts marks from the line after the new
      // one, so a mark on the next line stays where it was.
      editor.insertLines(line + 1, [rest], line + 2);
      line++;
      last++;
    } else {
      const tail = bd.isShort ? "" : " ".repeat(bd.endspaces) + rest;
      editor.setText(head + ch.repeat(count) + tail, line);
    }
  }
}

/** Blanks from column `from` to `to`, as tabs then spaces where tabs fit. */
function blanks(editor: Editor, from: number, to: number): string {
  const { tabstop, expandtab } = editor.options;
  let spaces = to - from;
  let tabs = 0;
  if (!expandtab) {
    const first = tabstop - (from % tabstop);
    if (spaces >= first) {
      spaces -= first;
      tabs = 1 + Math.floor(spaces / tabstop);
      spaces %= tabstop;
    }
  }
  return "\t".repeat(tabs) + " ".repeat(spaces);
}

/**
 * Neovim's `shift_block`: moves the text from the block's left edge on one
 * line `amount` times 'shiftwidth', by adding or removing blanks there.
 */
export function shiftBlock(
  editor: Editor,
  area: BlockArea,
  line: number,
  amount: number,
): void {
  const { tabstop, shiftwidth } = editor.options;
  const bd = blockPrep(editor, area, line, true);
  if (bd.isShort) return;
  const text = editor.lines[line] ?? "";
  const total = amount * shiftwidth;
  const widthAt = (col: number, vcol: number): number =>
    charWidth(charAt(text, col), vcol, tabstop);

  if (area.op === ">") {
    let width = total + bd.preWhitesp;
    let from = bd.startVcol - bd.preWhitesp;
    let next = bd.textcol;
    let split = bd.startspaces > 0;
    if (split) {
      if (text.charCodeAt(next) < 0x80) {
        next++;
      } else {
        from = 0;
        split = false;
      }
    }
    let vcol = bd.startVcol;
    while (isWhite(text.charAt(next))) {
      const w = widthAt(next, vcol);
      width += w;
      vcol += w;
      next++;
    }
    const head = bd.textcol - (bd.preWhitespChars - (split ? 1 : 0));
    editor.setText(
      text.slice(0, head) +
        blanks(editor, from, from + width) +
        text.slice(next),
      line,
    );
    return;
  }

  // The first non-blank after the block's left edge moves left, as far as
  // there are blanks to remove.
  let nonWhite = bd.textcol;
  if (bd.startspaces > 0) nonWhite = nextCol(text, nonWhite);
  let nonWhiteVcol = bd.startVcol;
  while (isWhite(text.charAt(nonWhite))) {
    nonWhiteVcol += widthAt(nonWhite, nonWhiteVcol);
    nonWhite++;
  }
  const shift = Math.min(nonWhiteVcol - area.startVcol, total);
  const destination = nonWhiteVcol - shift;
  let keep = bd.textcol;
  let keepVcol = bd.startVcol;
  if (bd.startspaces > 0) keepVcol -= bd.startCharVcols;
  while (keepVcol < destination) {
    const w = widthAt(keep, keepVcol);
    if (keepVcol + w > destination) break;
    keepVcol += w;
    keep = nextCol(text, keep);
  }
  editor.setText(
    text.slice(0, keep) +
      " ".repeat(destination - keepVcol) +
      text.slice(nonWhite),
    line,
  );
}

/**
 * Neovim's `block_insert`: puts `inserted` before (`I`) or after (`A`) the
 * block on every line from `first` to `last`.
 */
function insertInBlock(
  editor: Editor,
  area: BlockArea,
  first: number,
  last: number,
  inserted: string,
  toLineEnd: boolean,
): void {
  // Deleting back past the start of the line may have joined lines.
  const end = Math.min(last, editor.lineCount - 1);
  for (let line = first; line <= end; line++) {
    const bd = blockPrep(editor, area, line, true);
    if (bd.isShort && area.op === "I") continue;
    const text = editor.lines[line] ?? "";
    let width: number;
    let spaces = 0;
    let offset: number;
    if (area.op === "I") {
      width = bd.startCharVcols;
      spaces = bd.startspaces;
      offset = bd.textcol;
    } else {
      width = bd.endCharVcols;
      offset = bd.textcol + bd.textlen;
      if (!bd.isShort) {
        spaces = bd.endspaces > 0 ? width - bd.endspaces : 0;
        if (spaces !== 0) offset--;
      } else if (!toLineEnd) {
        spaces = area.endVcol - bd.endVcol + 1;
      }
    }
    if (spaces > 0) offset = charStart(text, offset);
    spaces = Math.max(spaces, 0);
    let rest = text.slice(offset);
    if (spaces > 0 && !bd.isShort && rest.startsWith("\t"))
      rest = " ".repeat(width - spaces) + rest.slice(1);
    editor.setText(
      text.slice(0, offset) + " ".repeat(spaces) + inserted + rest,
      line,
    );
  }
}

/** The end of Neovim's `op_change` for a block. */
function finishBlockChange(editor: Editor, block: BlockInsert): void {
  const { start, end, startVcol, endVcol } = block;
  const text = editor.lines[start.line] ?? "";
  let { textcol, preTextlen } = block;
  if (textcol > block.indentLength) {
    const indent = indentLength(text) - block.indentLength;
    preTextlen += indent;
    textcol += indent;
  }
  const length = text.length - preTextlen;
  if (length <= 0) return;
  const inserted = text.slice(textcol, textcol + length);
  // Deleting back past the start of the line may have joined lines.
  const last = Math.min(end.line, editor.lineCount - 1);
  for (let line = start.line + 1; line <= last; line++) {
    const area: BlockArea = { op: "c", startVcol, endVcol };
    const bd = blockPrep(editor, area, line, true);
    if (bd.isShort) continue;
    const old = editor.lines[line] ?? "";
    editor.setText(
      old.slice(0, bd.textcol) + inserted + old.slice(bd.textcol),
      line,
    );
  }
  editor.checkCursor();
}

/**
 * Copies what was typed on a block's first line to its other lines, once
 * insert mode ends. `insstart` and `insstartOrig` are Neovim's `Insstart` and
 * `Insstart_orig` at that point, with UTF-8 byte columns.
 */
export function finishBlockInsert(
  editor: Editor,
  block: BlockInsert,
  insstart: Position,
  insstartOrig: Position,
): void {
  if (block.command === "c") {
    finishBlockChange(editor, block);
    return;
  }
  const { tabstop } = editor.options;
  const toCol = (pos: Position): Position => ({
    line: pos.line,
    col: colForByte(editor.lines[pos.line] ?? "", pos.col),
  });
  const opStart = toCol(insstart);
  const origin = toCol(insstartOrig);
  const start = { ...block.start };
  if (origin.line === start.line && origin.col < start.col)
    start.col = origin.col;
  // With the cursor on another line there is nothing to copy.
  if (editor.cursor.line !== start.line) return;

  const text = editor.text;
  let { startVcol, endVcol, textcol, textlen, preTextlen } = block;
  let op = block.command;
  const indent = indentLength(text);
  const added = indent - block.indentLength;
  const indented = opStart.col > block.indentLength && added > 0;
  if (indented) textcol += added;
  if (start.line === origin.line && !block.toLineEnd && !indented) {
    // The insert moved back before where it started, over the old text.
    const vcol = vcolSpan(text, origin.col, tabstop).start;
    if (op === "I" ? start.col !== origin.col : start.col >= origin.col) {
      start.col = origin.col;
      if (op === "A") preTextlen += textlen;
      preTextlen -= vcol - startVcol;
      startVcol = vcol;
      op = "I";
    }
  }
  const shift =
    indented && textcol > indent
      ? indentWidth(text, tabstop) - block.indentWidth
      : 0;
  const now = blockPrep(
    editor,
    { op, startVcol: startVcol + shift, endVcol: endVcol + shift },
    start.line,
    true,
  );
  if (!block.toLineEnd || now.textlen < textlen) {
    if (op === "A") {
      preTextlen += now.textlen - textlen;
      if (now.endspaces > 0) now.textlen--;
    }
    textcol = now.textcol;
    textlen = now.textlen;
  }
  let from = textcol;
  let offset = 0;
  if (op === "A") {
    from += textlen;
    if (
      block.toLineEnd &&
      block.cursor.line === opStart.line &&
      block.cursor.col > opStart.col
    ) {
      offset = block.cursor.col - opStart.col;
      from -= offset;
      if (endVcol <= offset) return;
      endVcol -= offset + 1;
    }
  }
  from = Math.min(from, text.length);
  const length = text.length - from - preTextlen - offset;
  if (preTextlen < 0 || length <= 0) return;
  editor.uSave(start.line + 1, block.end.line + 2);
  insertInBlock(
    editor,
    { op, startVcol, endVcol },
    start.line + 1,
    block.end.line,
    text.slice(from, from + length),
    block.toLineEnd,
  );
  editor.cursor.col = start.col;
  editor.checkCursor();
}
