/**
 * Visual mode: selecting text and the commands that work on a selection,
 * following Neovim's `normal.c` (`nv_visual`, `v_visop`, `v_swap_corners`,
 * `nv_gv_cmd`) with 'selection' set to `inclusive`.
 *
 * The selection runs from `editor.visual.anchor` (Neovim's `VIsual`) to the
 * cursor, which may be at either end of it.
 */
import { setMark } from "./marks";
import { runScroll } from "./screen";
import {
  MOTION_SET,
  SCROLL_SET,
  TEXT_OBJECT_SET,
  charKey,
  isVisualOperation,
  nameKeys,
  type MotionCommand,
  type Operator,
  type ParsedVisual,
  type ScrollCommand,
  type VisualOperation,
} from "./commands";
import { cursorDown, runMotion } from "./cursor";
import { MAXCOL, isVisualMode, type Editor } from "./editor";
import type { Key } from "./keys";
import {
  executeRegister,
  replayRecorded,
  startRecording,
  stopRecording,
} from "./macro";
import { samePos } from "./motions";
import {
  doPendingOperator,
  doPut,
  newOpArg,
  newVisualRegion,
  type OpArg,
  type VisualOperator,
} from "./operators";
import { putRegister } from "./registers";
import type { Position, VisualMode } from "./state";
import { colForByte, cursorVcol, lastCol, vcolSpan } from "./text";
import { selectObject } from "./textobjects";

const MODE_KEYS = {
  v: "visual",
  V: "visual-line",
  "<C-v>": "visual-block",
} as const satisfies Record<string, VisualMode>;

type ModeKey = keyof typeof MODE_KEYS;

function isModeKey(command: string): command is ModeKey {
  return Object.hasOwn(MODE_KEYS, command);
}

/** Neovim's `end_visual_mode`: back to normal mode, remembering the area. */
export function endVisual(editor: Editor): void {
  const { anchor } = editor.visual;
  if (!isVisualMode(editor.mode) || !anchor) return;
  editor.saveArea(editor.mode, anchor, editor.cursor, editor.curswant);
  editor.visual.anchor = null;
  editor.mode = "normal";
  const cursor = editor.cursor;
  if (cursor.col > 0 && editor.gchar() === "")
    cursor.col = lastCol(editor.text);
}

/**
 * `v`, `V` and `<C-v>` in normal mode: Neovim's `nv_visual`. A count selects
 * as many characters or lines, or that many times the size of the area last
 * operated on.
 */
export function startVisual(
  editor: Editor,
  key: ModeKey,
  count0: number,
): void {
  const cursor = editor.cursor;
  const size = editor.visual.size;
  editor.mode = MODE_KEYS[key];
  const anchor = { ...cursor };
  if (count0 === 0 || !size) {
    editor.visual.anchor = anchor;
    if (count0 <= 1) return;
    if (key === "V") {
      if (!cursorDown(editor, count0 - 1)) editor.beepFlush();
    } else {
      runMotion(editor, newOpArg(null, cursor), "l", count0 - 1, undefined);
    }
    return;
  }

  // Neovim still has the column it computed in normal mode.
  const { tabstop } = editor.options;
  const vcol = cursorVcol(editor.text, cursor.col, tabstop, false);
  editor.visual.anchor = anchor;
  editor.mode = size.mode;
  const block = size.mode === "visual-block";
  if (size.mode !== "visual" || size.lineCount > 1) {
    cursor.line += size.lineCount * count0 - 1;
    editor.checkCursor();
  }
  if (size.vcol === MAXCOL) {
    editor.curswant = MAXCOL;
    editor.coladvance(MAXCOL);
  } else if (block) {
    const text = editor.lines[anchor.line] ?? "";
    const from =
      cursor.col === anchor.col
        ? vcol
        : vcolSpan(text, cursor.col, tabstop).start;
    editor.curswant = from + size.vcol * count0 - 1;
    editor.coladvance(editor.curswant);
  } else {
    if (size.mode === "visual") {
      editor.curswant =
        size.lineCount <= 1 ? vcol + size.vcol * count0 - 1 : size.vcol;
      editor.coladvance(editor.curswant);
    }
    editor.setCurswant = true;
  }
}

/** `o` and `O`: Neovim's `v_swap_corners`. */
function swapEnds(editor: Editor, key: "o" | "O"): void {
  const cursor = editor.cursor;
  const anchor = { ...(editor.visual.anchor ?? cursor) };
  const old = { ...cursor };
  if (key === "o" || editor.mode !== "visual-block") {
    editor.visual.anchor = old;
    cursor.line = anchor.line;
    cursor.col = anchor.col;
    editor.setCurswant = true;
    return;
  }
  // `O` in a block goes to the other corner on the same line.
  const { tabstop } = editor.options;
  const a = vcolSpan(editor.lines[old.line] ?? "", old.col, tabstop);
  const b = vcolSpan(editor.lines[anchor.line] ?? "", anchor.col, tabstop);
  const left = Math.min(a.start, b.start);
  const right = Math.max(a.end, b.end);
  const place = (line: number, vcol: number): void => {
    cursor.line = line;
    editor.coladvance(vcol);
  };
  place(anchor.line, left);
  editor.visual.anchor = { ...cursor };
  editor.curswant = right;
  place(old.line, right);
  if (cursor.col === old.col) {
    place(anchor.line, right);
    editor.visual.anchor = { ...cursor };
    place(old.line, left);
    editor.curswant = left;
  }
}

/**
 * `gv`: Neovim's `nv_gv_cmd`. Selects the last area again, or swaps it with
 * the selection.
 */
export function reselect(editor: Editor): void {
  const last = editor.visual.last;
  if (!last || last.start.line >= editor.lineCount) {
    editor.beepFlush();
    return;
  }
  const cursor = editor.cursor;
  const { anchor } = editor.visual;
  if (isVisualMode(editor.mode) && anchor)
    editor.saveArea(editor.mode, anchor, cursor, editor.curswant);
  editor.mode = last.mode;
  editor.curswant = last.curswant;
  const place = ({ line, col }: Position): void => {
    cursor.line = Math.min(line, editor.lineCount - 1);
    cursor.col = colForByte(editor.text, col);
  };
  place(last.start);
  editor.visual.anchor = { ...cursor };
  place(last.end);
}

/** The operator a command runs, and whether it takes whole lines. */
interface Operation {
  readonly op: Operator | VisualOperator;
  /** Takes whole lines, except for a block. */
  readonly lines?: true;
  /** Takes whole lines, even for a block. */
  readonly always?: true;
  /** A block reaches the end of every line. */
  readonly toLineEnd?: true;
}

/** Neovim's `v_visop` and the other commands that become an operator. */
const OPERATIONS: Readonly<
  Record<Exclude<VisualOperation, "p" | "P">, Operation>
> = {
  d: { op: "d" },
  x: { op: "d" },
  X: { op: "d", lines: true },
  D: { op: "d", lines: true, toLineEnd: true },
  c: { op: "c" },
  s: { op: "c" },
  C: { op: "c", lines: true, toLineEnd: true },
  S: { op: "c", always: true },
  R: { op: "c", always: true },
  y: { op: "y" },
  Y: { op: "y", lines: true },
  ">": { op: ">" },
  "<": { op: "<" },
  "g~": { op: "g~" },
  "~": { op: "g~" },
  gu: { op: "gu" },
  u: { op: "gu" },
  gU: { op: "gU" },
  U: { op: "gU" },
  J: { op: "J" },
  gJ: { op: "gJ" },
  r: { op: "r" },
  I: { op: "I", lines: true },
  A: { op: "A", lines: true },
  "<C-a>": { op: "<C-a>" },
  "<C-x>": { op: "<C-x>" },
  "g<C-a>": { op: "<C-a>" },
  "g<C-x>": { op: "<C-x>" },
  gc: { op: "gc" },
};

/** Runs `op` on the selection and returns the region it worked on. */
function operate(
  editor: Editor,
  operation: Operation,
  parsed: ParsedVisual,
  oldCol: number,
  regname: string | null = parsed.register ?? null,
): OpArg {
  const selected = isVisualMode(editor.mode) ? editor.mode : "visual";
  let mode = selected;
  if (operation.always || (operation.lines && mode !== "visual-block"))
    mode = "visual-line";
  else if (operation.toLineEnd) editor.curswant = MAXCOL;
  const { op } = operation;
  const oap = newOpArg(op, editor.visual.anchor ?? editor.cursor);
  oap.regname = regname;
  oap.visual = {
    ...newVisualRegion(selected),
    mode,
    count0: parsed.count0,
    sequential: parsed.command.startsWith("g<"),
    ...(parsed.char !== undefined && { char: parsed.char }),
  };
  const redo: Key[] = [
    ...(regname !== null ? ['"', regname] : []),
    "v",
    ...nameKeys(op),
    ...(op === "r" ? [charKey(parsed.char ?? "")] : []),
  ];
  doPendingOperator(editor, oap, oldCol, redo);
  return oap;
}

/**
 * `p` and `P`: the Visual mode part of Neovim's `nv_put_opt`. Replaces the
 * selection with the register. `p` then holds the text it replaced, `P`
 * leaves the registers alone.
 */
function putOver(editor: Editor, parsed: ParsedVisual): void {
  const register = putRegister(editor, parsed.register ?? null);
  const before = { ...editor.cursor };
  const anchor = editor.visual.anchor ?? before;
  const keep = parsed.command === "P";
  // The selection is deleted into the unnamed register, or none for `P`.
  const oap = operate(editor, OPERATIONS.d, parsed, 0, keep ? "_" : null);
  const mode = oap.visual?.mode ?? "visual";
  const empty = editor.emptyBuffer;
  const cursor = editor.cursor;
  // The cursor moved back when the end of the line or the text was deleted.
  const forward =
    mode === "visual-line"
      ? cursor.line < oap.start.line
      : cursor.col < oap.start.col;
  const area = doPut(editor, forward, Math.max(parsed.count0, 1), {
    mode,
    register,
    below: !keep,
    anchor,
  });
  if (mode === "visual-line" && forward && samePos(cursor, before)) {
    // The delete went to column 0 and the put back to where the cursor was,
    // which Neovim does not notice: it keeps 0 as the desired column.
    editor.curswant = 0;
    editor.setCurswant = false;
  }
  const last = editor.visual.last;
  if (last) editor.saveArea(last.mode, area.start, area.end, last.curswant);
  // With all lines deleted, an empty one is left over.
  const bottom = editor.lineCount - 1;
  if (empty && editor.lines[bottom] === "") {
    editor.deleteLines(bottom, 1);
    if (cursor.line >= editor.lineCount) {
      cursor.line = editor.lineCount - 1;
      editor.coladvance(MAXCOL);
    }
  }
}

/** Runs a complete Visual mode command. */
export function runVisual(editor: Editor, parsed: ParsedVisual): void {
  editor.updateCurswant();
  const oldCol = editor.curswant;
  const { count0, command, char } = parsed;
  if (command === "p" || command === "P") {
    putOver(editor, parsed);
  } else if (isVisualOperation(command)) {
    operate(editor, OPERATIONS[command], parsed, oldCol);
  } else if (isModeKey(command)) {
    if (editor.mode === MODE_KEYS[command]) endVisual(editor);
    else editor.mode = MODE_KEYS[command];
  } else if (command === "<Esc>") {
    endVisual(editor);
    editor.setCurswant = true;
  } else if (command === "o" || command === "O") {
    swapEnds(editor, command);
  } else if (command === "gv") {
    reselect(editor);
  } else if (command === "m") {
    if (!setMark(editor, char ?? "")) editor.beepFlush();
  } else if (command === "q") {
    if (editor.recording !== null) stopRecording(editor);
    else if (!startRecording(editor, char ?? "")) editor.beepFlush();
  } else if (command === "@") {
    if (!executeRegister(editor, char ?? "", Math.max(count0, 1)))
      editor.beepFlush();
  } else if (command === "Q") {
    // Vim's `defaults.vim` maps it to `gq`, which the engine does not have.
    if (
      editor.options.flavor === "vim" ||
      !replayRecorded(editor, Math.max(count0, 1))
    )
      editor.beepFlush();
  } else if (SCROLL_SET.has(command)) {
    runScroll(editor, command as ScrollCommand, count0);
  } else if (MOTION_SET.has(command)) {
    const oap = newOpArg(null, editor.cursor);
    if (
      !runMotion(
        editor,
        oap,
        command as MotionCommand,
        count0,
        char,
        parsed.text,
      )
    )
      editor.beepFlush();
  } else if (TEXT_OBJECT_SET.has(command)) {
    const oap = newOpArg(null, editor.cursor);
    const include = command.charAt(0) === "a";
    const kind = command.charAt(1);
    if (!selectObject(editor, oap, include, kind, Math.max(count0, 1)))
      editor.beepFlush();
  }
}
