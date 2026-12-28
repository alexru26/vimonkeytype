/**
 * `u` and `<C-r>`, ported from Neovim's `u_undoredo`: each entry of the change
 * swaps its saved lines with the current ones, and the cursor is placed the
 * way Neovim places it.
 */
import type { Editor } from "./editor";
import type { Position, UndoEntry, UndoHeader } from "./state";
import { colForByte } from "./text";

/** Swaps the lines of every entry in `header` and returns the reverse header. */
function undoRedo(editor: Editor, header: UndoHeader): UndoHeader {
  const uh = header.cursor;
  // The reverse change remembers whether the buffer is empty now.
  const wasEmpty = editor.emptyBuffer;
  // Vim numbers are 1-based; `newlnum` is the line above the new cursor.
  let newlnum = Number.MAX_SAFE_INTEGER;
  let newCursor = { line: editor.cursor.line, col: editor.cursor.col };
  const reversed: UndoEntry[] = [];
  const visualBefore = editor.visual.last;
  editor.setPcmark();
  editor.view.valid = false;
  const marksBefore = editor.marks;
  header.entries.forEach((uep, index) => {
    const lines = editor.lines;
    const top = uep.top;
    const bot = uep.bot === 0 || uep.bot === null ? lines.length + 1 : uep.bot;
    const oldsize = bot - top - 1;
    const newsize = uep.lines.length;

    if (top < newlnum) {
      const lnum = uh.line + 1;
      if (lnum >= top && lnum <= top + newsize + 1) {
        newCursor = { line: uh.line, col: uh.col };
        newlnum = lnum - 1;
      } else {
        // The first line that actually changed.
        let i = 0;
        while (i < newsize && i < oldsize && uep.lines[i] === lines[top + i])
          i++;
        if (
          i === newsize &&
          newlnum === Number.MAX_SAFE_INTEGER &&
          index === header.entries.length - 1
        ) {
          newlnum = top;
          newCursor = { ...newCursor, line: newlnum };
        } else if (i < newsize) {
          newlnum = top + i;
          newCursor = { ...newCursor, line: newlnum };
        }
      }
    }

    const saved = editor.spliceLines(top, oldsize, []);
    // Deleting every line leaves one empty line, which the first restored
    // line then replaces, as in Neovim.
    const emptyBuffer = lines.length === 0;
    if (emptyBuffer) {
      editor.spliceLines(0, 0, [""]);
      editor.emptyBuffer = true;
    }
    if (emptyBuffer && top === 0 && newsize > 0)
      editor.spliceLines(0, 1, uep.lines);
    else editor.spliceLines(top, 0, uep.lines);
    if (newsize > 0) editor.emptyBuffer = false;
    if (oldsize !== newsize) editor.adjustMarks(top, oldsize, newsize);
    reversed.unshift({
      top,
      bot: top + newsize + 1,
      lines: saved,
      lcount: uep.lcount,
    });
  });

  // Place the cursor (1-based `lnum` as in Neovim).
  let lnum = Math.min(Math.max(newCursor.line + 1, 1), editor.lineCount);
  const uhLnum = uh.line + 1;
  // Off by one line: back to where the change started (for "o").
  if (uhLnum + 1 === lnum && lnum > 1) lnum--;
  editor.cursor.line = lnum - 1;
  if (uhLnum === lnum) {
    editor.cursor.col = colForByte(editor.text, uh.col);
  } else {
    editor.beginlineSol();
  }
  editor.checkCursor();
  const lines = editor.lines;
  if (header.emptyBuffer && lines.length === 1 && lines[0] === "")
    editor.emptyBuffer = true;
  if (header.visual) editor.visual.last = header.visual;
  // Marks `a` to `z` go back to where they were before the change; the
  // reverse change remembers where they are now.
  const marks: Record<string, Position> = {};
  const reverseMarks: Record<string, Position> = {};
  for (const [name, pos] of Object.entries(editor.marks)) {
    if (pos) marks[name] = pos;
  }
  for (const name of "abcdefghijklmnopqrstuvwxyz") {
    const saved = header.marks[name];
    if (saved) marks[name] = saved;
    const before = marksBefore[name];
    if (before) reverseMarks[name] = before;
  }
  editor.marks = marks;
  return {
    entries: reversed,
    cursor: uh,
    emptyBuffer: wasEmpty,
    visual: header.visual && visualBefore,
    marks: reverseMarks,
  };
}

/**
 * `u` with a count. Stops early when there is nothing left to undo. A
 * replayed `u` undoes only the block still open, whatever its count.
 */
export function undo(editor: Editor, count: number): void {
  const times = editor.open ? 1 : count;
  editor.uSync();
  for (let n = 0; n < times; n++) {
    const header = editor.done.pop();
    if (!header) {
      editor.beepFlush();
      break;
    }
    editor.undone.push(undoRedo(editor, header));
  }
  editor.setCurswant = true;
}

/** `<C-r>` with a count. Stops early when there is nothing left to redo. */
export function redo(editor: Editor, count: number): void {
  for (let n = 0; n < count; n++) {
    const header = editor.undone.pop();
    if (!header) {
      editor.beepFlush();
      break;
    }
    editor.done.push(undoRedo(editor, header));
  }
  editor.setCurswant = true;
}
