/**
 * Marks and the jumplist, ported from Neovim's `mark.c` and the normal-mode
 * commands that use them: `m` (`nv_mark`), `'` and `` ` `` (`nv_gomark`),
 * `<C-o>` and `<Tab>` (`nv_pcmark`).
 *
 * Mark positions are kept in UTF-8 bytes, as Neovim keeps them, so a mark
 * stays on the same byte when the text before it changes.
 */
import type { Editor } from "./editor";
import { findPar, findSent } from "./motions";
import type { OpArg } from "./operators";
import type { NamedRegister, Position } from "./state";
import { colForByte } from "./text";

/** Neovim's `MAXCOL`, the column of `'>` after a linewise selection. */
const MAXCOL = 0x7fffffff;

/** A mark `m` can set: `a` to `z`, `A` to `Z` and `0` to `9`. */
function isNamedMark(name: string): boolean {
  return /^[a-zA-Z0-9]$/.test(name);
}

/** `m{name}`: Neovim's `setmark`. Returns false for a name it cannot set. */
export function setMark(editor: Editor, name: string): boolean {
  if (name === "'" || name === "`") {
    editor.markContext();
    return true;
  }
  const at = editor.inBytes(editor.cursor);
  if (name === "<" || name === ">") {
    const last = editor.visual.last;
    editor.visual.last = {
      mode: last?.mode ?? "visual",
      start: name === "<" ? at : (last?.start ?? at),
      end: name === ">" ? at : (last?.end ?? at),
      curswant: last?.curswant ?? 0,
    };
    return true;
  }
  if (!isNamedMark(name)) return false;
  editor.marks = { ...editor.marks, [name]: at };
  return true;
}

/**
 * Where mark `name` is, in bytes (Neovim's `mark_get`): null when it is not
 * set, "unknown" for a name that is no mark. `{`, `}`, `(` and `)` are
 * where those motions would go, without setting the jump mark.
 */
export function markPosition(
  editor: Editor,
  name: string,
): Position | null | "unknown" {
  if (isNamedMark(name)) return editor.marks[name as NamedRegister] ?? null;
  if (name === "'" || name === "`") return editor.jumps.pcmark;
  if (name === "<" || name === ">") {
    const last = editor.visual.last;
    if (!last) return null;
    const startFirst =
      last.start.line < last.end.line ||
      (last.start.line === last.end.line && last.start.col < last.end.col);
    const pos = (name === "<") === startFirst ? last.start : last.end;
    if (last.mode !== "visual-line") return pos;
    return { line: pos.line, col: name === "<" ? 0 : MAXCOL };
  }
  if ("{}()".includes(name)) {
    const cursor = { ...editor.cursor };
    const found =
      name === "{" || name === "}"
        ? findPar(editor.lines, cursor, name === "}", 1)
        : findSent(editor.lines, cursor, name === ")", 1);
    return found ? editor.inBytes(cursor) : "unknown";
  }
  return "unknown";
}

/**
 * Neovim's `mark_move_to` within the buffer: checks the mark, then moves
 * the cursor to it, to the first non-blank of its line when `linewise`.
 */
function moveToMark(
  editor: Editor,
  mark: Position | null | "unknown",
  linewise: boolean,
  context: boolean,
): boolean {
  if (mark === null || mark === "unknown") return false;
  if (mark.line >= editor.lineCount) return false;
  if (context) editor.setPcmark();
  const cursor = editor.cursor;
  cursor.line = mark.line;
  cursor.col = colForByte(editor.text, mark.col);
  if (linewise) editor.beginlineWhite(true);
  editor.checkCursor();
  return true;
}

/**
 * `'{name}`, `` `{name} `` and their `g` forms (Neovim's `nv_gomark` and
 * `nv_mark_move_to`). The `g` forms leave the jumplist alone.
 */
export function gotoMark(
  editor: Editor,
  oap: OpArg,
  command: "'" | "`" | "g'" | "g`",
  name: string,
): boolean {
  const linewise = command === "'" || command === "g'";
  const ok = moveToMark(
    editor,
    markPosition(editor, name),
    linewise,
    !command.startsWith("g"),
  );
  oap.motionType = linewise ? "line" : "char";
  if (command === "`") oap.useRegOne = true;
  oap.inclusive = false;
  editor.setCurswant = true;
  return ok;
}

/**
 * `<C-o>` (a negative `count`) and `<Tab>`: Neovim's `nv_pcmark`, moving
 * through the jumplist.
 */
export function jumpThroughList(editor: Editor, count: number): boolean {
  const entry = editor.jumplistEntry(count);
  if (entry === null) return false;
  moveToMark(editor, entry, false, false);
  editor.setCurswant = true;
  return true;
}
