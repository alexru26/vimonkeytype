/**
 * Runs the motions, each following its `nv_*` function in Neovim's
 * `normal.c`. A motion moves the cursor and records how an operator uses it.
 */
import type { MotionCommand } from "./commands";
import { MAXCOL, isVisualMode, type Editor } from "./editor";
import { findMatch } from "./findmatch";
import { gotoMark } from "./marks";
import { screenLine } from "./screen";
import { normalSearch, searchIdent, searchNext } from "./search";
import {
  bckWord,
  bckendWord,
  endWord,
  findPar,
  findSent,
  fwdWord,
  isBefore,
  matchPair,
  matchTokenEnd,
  percentLine,
  searchChar,
  type LastFind,
} from "./motions";
import {
  doPendingOperator,
  newOpArg,
  newVisualRegion,
  type OpArg,
} from "./operators";
import {
  byteLength,
  colForByte,
  isWhite,
  lastCol,
  nextCol,
  prevCol,
} from "./text";

/** Neovim's `cursor_down`: false when already on the last line. */
export function cursorDown(editor: Editor, n: number): boolean {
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
 * a line ends on it instead, and includes it. A selection may end there.
 */
function adjustCursor(editor: Editor, oap: OpArg): void {
  const cursor = editor.cursor;
  if (editor.visual.anchor) return;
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
    // A selection may include the line break.
    const last = editor.visual.anchor ? text.length : text.length - 1;
    if (cursor.col < text.length && next <= last) {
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
 * a count it selects up to the match, including the whole matched word (a
 * comment end, `#endif`), or only the character under the cursor when there
 * is no match. With a count it is a charwise exclusive jump.
 */
function matchitOperator(editor: Editor, oap: OpArg, count0: number): boolean {
  const cursor = editor.cursor;
  oap.motionType = "char";
  oap.inclusive = false;
  if (count0 !== 0) {
    if (count0 > 100) return true;
    editor.setPcmark();
    cursor.line = percentLine(editor.lineCount, count0);
    editor.beginlineSol();
    // matchit runs `normal! {count}%`, a command of its own, which checks
    // the jump when it ends.
    editor.checkPcmark();
    return true;
  }
  const start = { ...cursor };
  const matched = matchPair(editor.lines, cursor, () => editor.markContext());
  if (matched && isBefore(start, cursor)) {
    const end = matchTokenEnd(editor.lines, cursor);
    if (end - 1 > cursor.col) cursor.col = end - 1;
  }
  oap.visual = newVisualRegion("visual");
  editor.setCurswant = true;
  return true;
}

/**
 * `%` in Visual mode, which matchit also maps. The mapping leaves Visual mode
 * with `:`, finds the match, reselects the area with `gv` and jumps to a mark
 * it set on the match. It does not set the mark, and so does not move, when
 * the cursor started in the column just past the end of the match's line.
 */
function matchitVisual(editor: Editor, count0: number): void {
  const cursor = editor.cursor;
  const end = { ...cursor };
  const { mode, curswant } = editor;
  const anchor = editor.visual.anchor ?? end;
  const selected = isVisualMode(mode) ? mode : "visual";
  // `:` is an operator here, which goes to the start of the selection.
  const oap = newOpArg(null, anchor);
  oap.visual = newVisualRegion(selected);
  doPendingOperator(editor, oap, curswant, []);
  editor.updateCurswant();
  if (count0 === 0) {
    cursor.line = end.line;
    cursor.col = end.col;
  }
  if (cursor.col > 0 && editor.gchar() === "")
    cursor.col = prevCol(editor.text, cursor.col);
  if (count0 === 0) {
    matchPair(editor.lines, cursor, () => editor.markContext());
  } else if (count0 <= 100) {
    editor.setPcmark();
    cursor.line = percentLine(editor.lineCount, count0);
    editor.beginlineSol();
  }
  // `:if col("''") != col("$")`: the mark goes on the match unless the
  // mark's column is just past the end of the match's line.
  const before = editor.jumps.pcmark;
  if ((before === null ? 0 : before.col + 1) !== byteLength(editor.text) + 1)
    editor.markContext();
  // `gv` goes back to the end of the selection, and `` ` `` jumps from
  // there to the mark.
  const target = editor.jumps.pcmark;
  if (target === null) {
    cursor.line = end.line;
    cursor.col = end.col;
    editor.beepFlush();
  } else {
    editor.setPcmark(end);
    cursor.line = target.line;
    cursor.col = colForByte(editor.lines[target.line] ?? "", target.col);
  }
  editor.mode = mode;
  editor.visual.anchor = anchor;
  editor.tab = null;
  editor.setCurswant = true;
}

/** The built-in `%`: Neovim's `nv_percent` without matchit. */
function builtinPercent(editor: Editor, oap: OpArg, count0: number): boolean {
  const cursor = editor.cursor;
  oap.inclusive = true;
  if (count0 !== 0) {
    if (count0 > 100) return false;
    oap.motionType = "line";
    editor.setPcmark();
    cursor.line = percentLine(editor.lineCount, count0);
    editor.beginlineSol();
    return true;
  }
  oap.motionType = "char";
  oap.useRegOne = true;
  const match = findMatch(editor.lines, cursor);
  if (!match) return false;
  editor.setPcmark();
  if (match.linewise) oap.motionType = "line";
  cursor.line = match.pos.line;
  cursor.col = match.pos.col;
  editor.setCurswant = true;
  return true;
}

/**
 * Runs a motion, moving the cursor and recording in `oap` how an operator
 * uses it. Returns false when it failed (Neovim's `clearopbeep`).
 */
export function runMotion(
  editor: Editor,
  oap: OpArg,
  command: MotionCommand,
  count0: number,
  char: string | undefined,
  text?: string,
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
    case "<NL>":
    case "k":
      oap.motionType = "line";
      return command !== "k"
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
      // Neovim's `nv_goto`.
      oap.motionType = "line";
      editor.setPcmark();
      const lnum =
        count0 !== 0 ? count0 : command === "gg" ? 1 : editor.lineCount;
      cursor.line = Math.min(Math.max(lnum, 1), editor.lineCount) - 1;
      editor.beginlineSol();
      return true;
    }
    case "%":
      if (editor.options.flavor === "vim")
        return builtinPercent(editor, oap, count0);
      if (editor.visual.anchor) {
        matchitVisual(editor, count0);
        return true;
      }
      if (operating) return matchitOperator(editor, oap, count0);
      if (count0 !== 0) {
        if (count0 > 100) return false;
        oap.motionType = "line";
        editor.setPcmark();
        cursor.line = percentLine(editor.lineCount, count0);
        editor.beginlineSol();
        return true;
      }
      oap.motionType = "char";
      oap.inclusive = true;
      if (!matchPair(lines, cursor, () => editor.markContext())) return false;
      editor.setCurswant = true;
      return true;
    case "(":
    case ")":
      // Neovim's `nv_brace`.
      oap.motionType = "char";
      oap.useRegOne = true;
      oap.inclusive = false;
      editor.setCurswant = true;
      if (!findSent(lines, cursor, command === ")", count1, jump(editor)))
        return false;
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
      if (!findPar(lines, cursor, forward, count1, jump(editor))) return false;
      if (forward && cursor.line === lines.length - 1 && editor.text !== "")
        oap.inclusive = true;
      return true;
    }
    case "'":
    case "`":
    case "g'":
    case "g`":
      return gotoMark(editor, oap, command, char ?? "");
    case "H":
    case "M":
    case "L":
      oap.motionType = "line";
      screenLine(editor, command, count1, operating);
      return true;
    case "/":
    case "?":
      // Neovim's `nv_search`.
      return (
        normalSearch(editor, oap, command, text ?? "", count1, {
          mark: true,
        }) !== 0
      );
    case "n":
    case "N":
      return searchNext(editor, oap, count1, command === "N");
    case "*":
    case "#":
    case "g*":
    case "g#":
      return searchIdent(editor, oap, command, count1);
  }
}

/** Neovim's `setpcmark` where a search moves the cursor. */
function jump(editor: Editor): () => void {
  return () => editor.setPcmark();
}
