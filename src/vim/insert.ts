/**
 * Insert mode, ported from Neovim's `edit.c` and `change.c` with Neovim's
 * defaults: 'autoindent', 'smarttab', 'backspace' set to `indent,eol,start`
 * and 'softtabstop' 0. 'tabstop', 'shiftwidth' and 'expandtab' come from the
 * state's options.
 *
 * Neovim maps `<C-w>` and `<C-u>` to `<C-g>u<C-w>` and `<C-g>u<C-u>`, which
 * start a new undo block first. That is modeled here too.
 */
import type { Editor } from "./editor";
import { isPrintable, type Key } from "./keys";
import type { InsertCommand } from "./state";
import {
  byteLength,
  charAt,
  charClass,
  charWidth,
  indentLength,
  indentWidth,
  isSpace,
  isWhite,
  isWordChar,
  makeIndent,
  nextCol,
  prevCol,
  vcolSpan,
} from "./text";

/** Starts insert mode with `i`, `a`, `I`, `A`, `o` or `O`. */
export function startInsert(
  editor: Editor,
  command: InsertCommand,
  count: number,
): void {
  let didAutoindent = false;
  switch (command) {
    case "A":
      editor.cursor.col = editor.text.length;
      break;
    case "I":
      editor.beginlineWhite(false);
      break;
    case "a":
      if (editor.gchar() !== "")
        editor.cursor.col = nextCol(editor.text, editor.cursor.col);
      break;
    case "i":
      break;
    case "o":
    case "O": {
      const lnum = editor.cursor.line + 1;
      if (command === "O") editor.uSave(lnum - 1, lnum);
      else editor.uSave(lnum, lnum + 1);
      const { tabstop, expandtab } = editor.options;
      const indent = makeIndent(
        indentWidth(editor.text, tabstop),
        tabstop,
        expandtab,
      );
      const at = command === "O" ? editor.cursor.line : editor.cursor.line + 1;
      editor.lines.splice(at, 0, indent);
      editor.cursor.line = at;
      editor.cursor.col = indent.length;
      didAutoindent = true;
      break;
    }
  }
  editor.mode = "insert";
  const start = {
    line: editor.cursor.line,
    col:
      command === "o" || command === "O"
        ? 0
        : byteLength(editor.text.slice(0, editor.cursor.col)),
  };
  editor.insert = {
    command,
    repeat: count - 1,
    typed: [],
    replaying: false,
    start,
    startOrig: start,
    updateStartOrig: true,
    didAutoindent,
    needUndo: true,
  };
  editor.curswant = editor.virtcol();
  editor.setCurswant = false;
}

/** The cursor with a UTF-8 byte column, for comparing with `Insstart`. */
function cursorBytes(editor: Editor): { line: number; col: number } {
  return {
    line: editor.cursor.line,
    col: byteLength(editor.text.slice(0, editor.cursor.col)),
  };
}

/** Neovim's `Insstart_orig` follows a deletion before it. */
function followDeletion(editor: Editor): void {
  const s = session(editor);
  const cur = cursorBytes(editor);
  if (cur.line === s.startOrig.line && cur.col < s.startOrig.col)
    s.startOrig = cur;
}

function session(editor: Editor): NonNullable<Editor["insert"]> {
  if (!editor.insert) throw new Error("Not in insert mode");
  return editor.insert;
}

/** Neovim's `stop_arrow`: start an undo block before the first change. */
function beforeChange(editor: Editor): void {
  const s = session(editor);
  if (s.needUndo) {
    editor.uSaveCursor();
    s.needUndo = false;
  }
}

/** Inserts `text` at the cursor and moves the cursor after it. */
function insertText(editor: Editor, text: string): void {
  const line = editor.text;
  const col = editor.cursor.col;
  editor.setText(line.slice(0, col) + text + line.slice(col));
  editor.cursor.col = col + text.length;
}

/** Deletes the character under the cursor (Neovim's `del_char(false)`). */
function deleteChar(editor: Editor): void {
  const line = editor.text;
  const col = editor.cursor.col;
  editor.setText(line.slice(0, col) + line.slice(nextCol(line, col)));
}

function typeChar(editor: Editor, ch: string): void {
  beforeChange(editor);
  insertText(editor, ch);
  session(editor).didAutoindent = false;
}

/** `<CR>`: Neovim's `ins_eol` and `open_line` in insert mode. */
function newLine(editor: Editor): void {
  beforeChange(editor);
  const s = session(editor);
  const { tabstop, expandtab } = editor.options;
  const saved = editor.text;
  const col = editor.cursor.col;
  let head = saved.slice(0, col);
  // The indent comes from the text before the cursor only.
  const indent = indentWidth(head, tabstop);
  let rest = saved.slice(col);
  rest = rest.slice(indentLength(rest));
  const newIndent = indent > 0 ? makeIndent(indent, tabstop, expandtab) : "";
  // A line holding only an automatic indent loses its trailing blanks.
  if (s.didAutoindent) head = head.replace(/[ \t]+$/, "");
  editor.setText(head);
  editor.lines.splice(editor.cursor.line + 1, 0, newIndent + rest);
  editor.cursor.line++;
  editor.cursor.col = newIndent.length;
  s.didAutoindent = true;
}

type BackspaceMode = "char" | "word" | "line";

/**
 * `<BS>`, `<C-w>` and `<C-u>`: Neovim's `ins_bs`. Returns false when there is
 * nothing before the cursor to delete.
 */
function backspace(editor: Editor, initialMode: BackspaceMode): boolean {
  const s = session(editor);
  const cursor = editor.cursor;
  if (cursor.line === 0 && cursor.col === 0) return false;
  beforeChange(editor);
  const inIndent = editor.inIndent();

  if (cursor.col === 0) {
    // Join with the previous line.
    if (cursor.line === s.start.line) {
      const lnum = cursor.line + 1;
      editor.uSave(lnum - 2, lnum + 1);
      s.start = {
        line: s.start.line - 1,
        col: byteLength(editor.lines[s.start.line - 1] ?? ""),
      };
    }
    const prev = editor.lines[cursor.line - 1] ?? "";
    editor.lines.splice(cursor.line - 1, 2, prev + editor.text);
    cursor.line--;
    cursor.col = prev.length;
    s.didAutoindent = false;
  } else {
    let mincol = 0;
    if (initialMode === "line") {
      const firstNonBlank = indentLength(editor.text);
      if (firstNonBlank < cursor.col) mincol = firstNonBlank;
    }
    if (initialMode === "char" && inIndent) {
      deleteToShiftwidth(editor);
    } else {
      deleteBackward(editor, initialMode, mincol);
    }
  }

  if (cursorBytes(editor).col <= 1) s.didAutoindent = false;
  followDeletion(editor);
  return true;
}

/** `<BS>` in the indent with 'smarttab': back to a 'shiftwidth' multiple. */
function deleteToShiftwidth(editor: Editor): void {
  const { tabstop, shiftwidth } = editor.options;
  const cursor = editor.cursor;
  const line = editor.text;
  let vcol = 0;
  let spaceCol = 0;
  let spaceVcol = 0;
  let prevSpace = false;
  for (let i = 0; i < cursor.col;) {
    const ch = charAt(line, i);
    const curSpace = isWhite(ch);
    if (!prevSpace && curSpace) {
      spaceCol = i;
      spaceVcol = vcol;
    }
    vcol += charWidth(ch, vcol, tabstop);
    i = nextCol(line, i);
    prevSpace = curSpace;
  }
  let wantVcol = vcol > 0 ? vcol - 1 : 0;
  wantVcol -= wantVcol % shiftwidth;
  for (;;) {
    const size = charWidth(charAt(line, spaceCol), spaceVcol, tabstop);
    if (spaceVcol + size > wantVcol || spaceCol >= line.length) break;
    spaceVcol += size;
    spaceCol = nextCol(line, spaceCol);
  }
  while (cursor.col > spaceCol) {
    cursor.col = prevCol(editor.text, cursor.col);
    deleteChar(editor);
  }
  for (; spaceVcol < wantVcol; spaceVcol++) {
    followDeletion(editor);
    insertText(editor, " ");
  }
}

/** Deletes one character, a word, or up to the line start. */
function deleteBackward(
  editor: Editor,
  initialMode: BackspaceMode,
  mincol: number,
): void {
  const s = session(editor);
  const cursor = editor.cursor;
  let mode: BackspaceMode | "word-not-space" = initialMode;
  let wordChar = false;
  let cclass = charClass(editor.gchar());
  do {
    cursor.col = prevCol(editor.text, cursor.col);
    const cc = editor.gchar();
    const prevClass = cclass;
    cclass = charClass(cc);
    if (mode === "word" && !isSpace(cc)) {
      mode = "word-not-space";
      wordChar = isWordChar(cc);
    } else if (
      mode === "word-not-space" &&
      (isSpace(cc) || isWordChar(cc) !== wordChar || prevClass !== cclass)
    ) {
      cursor.col = nextCol(editor.text, cursor.col);
      break;
    }
    deleteChar(editor);
    if (mode === "char") break;
  } while (
    cursor.col > mincol &&
    (cursor.line !== s.startOrig.line ||
      cursorBytes(editor).col !== s.startOrig.col)
  );
}

/**
 * `<Tab>`: Neovim's `ins_tab`. With 'smarttab' a tab in the indent goes to
 * the next 'shiftwidth' multiple, elsewhere to the next 'tabstop' multiple.
 * Spaces make up the gap, and without 'expandtab' they become tabs again.
 */
function tab(editor: Editor): void {
  const { tabstop, shiftwidth, expandtab } = editor.options;
  const inIndent = editor.inIndent();
  if (!expandtab && !(inIndent && shiftwidth !== tabstop)) {
    typeChar(editor, "\t");
    return;
  }
  beforeChange(editor);
  session(editor).didAutoindent = false;
  const step = inIndent ? shiftwidth : tabstop;
  insertText(editor, " ".repeat(step - (editor.virtcol() % step)));
  if (!expandtab) spacesToTabs(editor);
}

/**
 * The end of Neovim's `ins_tab` without 'expandtab': the blanks before the
 * cursor become as many tabs as fit, then spaces.
 */
function spacesToTabs(editor: Editor): void {
  const s = session(editor);
  const { tabstop } = editor.options;
  const cursor = editor.cursor;
  const line = editor.text;
  const wantVcol = editor.virtcol();
  let col = cursor.col;
  while (col > 0 && isWhite(line.charAt(col - 1))) col--;
  let vcol = vcolSpan(line, col, tabstop).start;
  // Blanks are single code units, so the run can be edited as an array.
  const blanks = line.slice(0, cursor.col).split("");
  let changed = false;
  for (; col < cursor.col && isWhite(blanks[col] ?? ""); col++) {
    // Each blank is measured as the tab it would become.
    const width = charWidth("\t", vcol, tabstop);
    if (vcol + width > wantVcol) break;
    if (blanks[col] !== "\t") {
      blanks[col] = "\t";
      if (!changed) {
        changed = true;
        const bytes = byteLength(line.slice(0, col));
        if (cursor.line === s.start.line && bytes < s.start.col)
          s.start = { line: cursor.line, col: bytes };
      }
    }
    vcol += width;
  }
  if (!changed) return;
  for (; vcol < wantVcol && blanks[col] === " "; col++) vcol++;
  editor.setText(blanks.slice(0, col).join("") + line.slice(cursor.col));
  cursor.col = col;
}

/** `<C-g>u`: close the undo block; the next change starts a new one. */
function breakUndo(editor: Editor): void {
  const s = session(editor);
  editor.uSync();
  s.needUndo = true;
  s.updateStartOrig = false;
  s.start = cursorBytes(editor);
}

/** `<Esc>`: Neovim's `ins_esc` and `stop_insert`. */
function escape(editor: Editor): void {
  const s = session(editor);
  // A count replays the typed keys in a loop, not by recursion, so a large
  // count cannot overflow the stack.
  if (s.repeat > 0 && !s.replaying) {
    s.replaying = true;
    const prefix: Key[] =
      s.command === "o" || s.command === "O" ? ["<NL>"] : [];
    const keys = [...prefix, ...s.typed];
    while (s.repeat > 0) {
      s.repeat--;
      for (const key of keys) insertKey(editor, key);
      if (s.updateStartOrig) s.startOrig = s.start;
    }
    updateInsertCurswant(editor);
  }
  const cursor = editor.cursor;
  const colBefore = cursor.col;
  if (s.didAutoindent) removeAutoindent(editor);
  if (colBefore === cursor.col) editor.setCurswant = true;
  if (cursor.col !== 0) cursor.col = prevCol(editor.text, cursor.col);
  editor.mode = "normal";
  editor.insert = null;
  editor.uSync();
}

/** Leaving a line that holds only an automatic indent removes the indent. */
function removeAutoindent(editor: Editor): void {
  const cursor = editor.cursor;
  const prevCol_ = cursor.col;
  let cc = "";
  for (;;) {
    if (editor.gchar() === "" && cursor.col > 0) cursor.col--;
    cc = editor.gchar();
    if (!isWhite(cc)) break;
    deleteChar(editor);
    // Deleting the last character keeps the cursor off the end of the line.
    if (cursor.col > 0 && cursor.col >= editor.text.length) cursor.col--;
  }
  if (
    cursor.col < prevCol_ &&
    cc !== "" &&
    cursor.col + 1 >= editor.text.length
  ) {
    cursor.col++;
  }
}

/** Handles one key in insert mode. */
export function insertKey(editor: Editor, key: Key): void {
  const s = session(editor);
  if (s.updateStartOrig) s.startOrig = s.start;
  // Keys are kept for a count to replay, except a backspace that did
  // nothing, which Neovim leaves out of its redo buffer too.
  const record = (): void => {
    if (!s.replaying) s.typed = [...s.typed, key];
  };
  switch (key) {
    case "<Esc>":
      escape(editor);
      return;
    case "<CR>":
    case "<NL>":
      record();
      newLine(editor);
      break;
    case "<BS>":
    case "<C-h>":
      if (backspace(editor, "char")) record();
      break;
    case "<C-w>":
      if (!s.replaying) breakUndo(editor);
      if (backspace(editor, "word")) record();
      break;
    case "<C-u>":
      if (!s.replaying) breakUndo(editor);
      if (backspace(editor, "line")) record();
      break;
    case "<Tab>":
      record();
      tab(editor);
      break;
    default:
      if (!isPrintable(key)) return;
      record();
      typeChar(editor, key);
  }
  // A replay only needs the column after its last key (see `escape`).
  if (!s.replaying) updateInsertCurswant(editor);
}

/** In insert mode the wanted column follows the cursor after every key. */
function updateInsertCurswant(editor: Editor): void {
  editor.curswant = editor.virtcol();
  editor.setCurswant = false;
}
