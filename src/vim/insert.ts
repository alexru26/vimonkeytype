/**
 * Insert mode, ported from Neovim's `edit.c` and `change.c` with 'backspace'
 * set to `indent,eol,start` and 'softtabstop' 0, as both flavors have them.
 * 'tabstop', 'shiftwidth', 'expandtab', 'autoindent' and 'smarttab' come
 * from the state's options.
 *
 * Neovim maps `<C-w>` and `<C-u>` to `<C-g>u<C-w>` and `<C-g>u<C-u>`, which
 * start a new undo block first (Vim's `defaults.vim` maps only `<C-u>`). That
 * is modeled here too, except for keys replayed by `.`, which are not mapped.
 *
 * Replace mode (`R`) shares this code, as in Neovim: typed characters
 * replace the ones under the cursor, and Neovim's replace stack remembers
 * them so `<BS>` can put them back.
 */
import { finishBlockInsert } from "./block";
import { insertCheck } from "./screen";
import type { Editor } from "./editor";
import { isPrintable, textKeys, type Key } from "./keys";
import { dec } from "./motions";
import { isRegisterChar, putRegister } from "./registers";
import type { BlockInsert, InsertCommand, Register } from "./state";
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

/**
 * Starts insert mode with `i`, `a`, `I`, `A`, `o` or `O`, after the delete
 * of `c`, Replace mode with `R`, or the insert that `r<CR>` uses.
 * `redoPrefix` holds the keys of the command, which `.` repeats together
 * with the keys typed. `didAutoindent` is set when `cc` kept the indent, and
 * `block` when the text typed goes on every line of a block.
 */
export function startInsert(
  editor: Editor,
  command: InsertCommand,
  count: number,
  redoPrefix: readonly Key[],
  didAutoindent = false,
  block: BlockInsert | null = null,
): void {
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
    case "o":
    case "O": {
      const lnum = editor.cursor.line + 1;
      if (command === "O") editor.uSave(lnum - 1, lnum);
      else editor.uSave(lnum, lnum + 1);
      const { tabstop, expandtab, autoindent } = editor.options;
      const indent = autoindent
        ? makeIndent(indentWidth(editor.text, tabstop), tabstop, expandtab)
        : "";
      const at = command === "O" ? editor.cursor.line : editor.cursor.line + 1;
      editor.insertLines(at, [indent]);
      editor.cursor.line = at;
      editor.cursor.col = indent.length;
      didAutoindent = autoindent;
      break;
    }
    default:
      break;
  }
  editor.mode = command === "R" ? "replace" : "insert";
  const start = {
    line: editor.cursor.line,
    col:
      command === "o" || command === "O"
        ? 0
        : byteLength(editor.text.slice(0, editor.cursor.col)),
  };
  editor.insert = {
    command,
    // `r<CR>` inserts one line break whatever its count.
    repeat: command === "r" ? 0 : count - 1,
    typed: [],
    replaying: false,
    start,
    startOrig: start,
    updateStartOrig: true,
    didAutoindent,
    needUndo: true,
    redoPrefix,
    block,
    ctrlR: null,
    oldTopline: -1,
    didBackspace: true,
  };
  editor.curswant = editor.virtcol();
  editor.setCurswant = false;
}

/** Neovim's `Insstart_orig` follows a deletion before it. */
function followDeletion(editor: Editor): void {
  const s = session(editor);
  const cur = editor.inBytes(editor.cursor);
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

function replacing(editor: Editor): boolean {
  return editor.mode === "replace";
}

function pushReplace(editor: Editor, entry: string | null): void {
  editor.replaceStack = [...editor.replaceStack, entry];
}

/**
 * Neovim's `replace_pop_if_nul`: -1 for an empty stack, 0 after popping a
 * NUL from the top, 1 when a character is on top (left there).
 */
function replacePopIfNul(editor: Editor): -1 | 0 | 1 {
  const stack = editor.replaceStack;
  if (stack.length === 0) return -1;
  if (stack[stack.length - 1] !== null) return 1;
  editor.replaceStack = stack.slice(0, -1);
  return 0;
}

/** Neovim's `mb_replace_pop_ins`: pops a character and inserts it. */
function replacePopChar(editor: Editor): void {
  const stack = editor.replaceStack;
  editor.replaceStack = stack.slice(0, -1);
  insertText(editor, stack[stack.length - 1] ?? "");
}

/**
 * Neovim's `replace_pop_ins`: puts back the characters up to the next NUL,
 * leaving the cursor on the first of them.
 */
function replacePopIns(editor: Editor): void {
  while (replacePopIfNul(editor) > 0) {
    replacePopChar(editor);
    dec(editor.lines, editor.cursor);
  }
}

/**
 * Neovim's `replace_do_bs`: `<BS>` over the character under the cursor
 * puts back what it replaced, deletes it when it was added, and leaves it
 * when it was there before Replace mode started.
 */
function replaceDoBs(editor: Editor): void {
  const cc = replacePopIfNul(editor);
  if (cc > 0) {
    deleteChar(editor);
    replacePopIns(editor);
  } else if (cc === 0) {
    deleteChar(editor);
  }
}

/** Neovim's `replace_join`: removes the `off`-th NUL from the top. */
function replaceJoin(editor: Editor, off: number): void {
  const stack = [...editor.replaceStack];
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i] === null && off-- <= 0) {
      stack.splice(i, 1);
      break;
    }
  }
  editor.replaceStack = stack;
}

/**
 * Neovim's `ins_char`: inserts `ch`, or in Replace mode replaces the
 * character under the cursor with it, remembering the old one.
 */
function insChar(editor: Editor, ch: string): void {
  if (!replacing(editor)) {
    insertText(editor, ch);
    return;
  }
  const text = editor.text;
  const col = editor.cursor.col;
  const old = charAt(text, col);
  pushReplace(editor, null);
  if (old !== "") pushReplace(editor, old);
  editor.setText(text.slice(0, col) + ch + text.slice(col + old.length));
  editor.cursor.col = col + ch.length;
}

/** Deletes one character, or in Replace mode undoes its replacement. */
function backspaceChar(editor: Editor): void {
  if (replacing(editor)) replaceDoBs(editor);
  else deleteChar(editor);
}

function typeChar(editor: Editor, ch: string): void {
  beforeChange(editor);
  insChar(editor, ch);
  session(editor).didAutoindent = false;
}

/** `<CR>`: Neovim's `ins_eol` and `open_line` in insert mode. */
function newLine(editor: Editor): void {
  beforeChange(editor);
  const s = session(editor);
  const replace = replacing(editor);
  // In Replace mode a line break replaces nothing; the stack records it
  // and the blanks it removes, so `<BS>` can join the line again.
  if (replace) pushReplace(editor, null);
  const { tabstop, expandtab, autoindent } = editor.options;
  const saved = editor.text;
  const col = editor.cursor.col;
  let head = saved.slice(0, col);
  // The indent comes from the text before the cursor only.
  const indent = autoindent ? indentWidth(head, tabstop) : 0;
  let rest = saved.slice(col);
  // 'autoindent' also drops the blanks the moved text starts with.
  const blanks = autoindent ? rest.slice(0, indentLength(rest)) : "";
  rest = rest.slice(blanks.length);
  if (replace) {
    pushReplace(editor, null);
    for (const blank of blanks) pushReplace(editor, blank);
  }
  const newIndent = indent > 0 ? makeIndent(indent, tabstop, expandtab) : "";
  if (replace) {
    for (let i = 0; i < newIndent.length; i++) pushReplace(editor, null);
  }
  // A line holding only an automatic indent loses its trailing blanks, and
  // in Replace mode a NUL from the stack for each (Neovim's
  // `truncate_spaces`).
  if (s.didAutoindent) {
    const trimmed = head.replace(/[ \t]+$/, "");
    if (replace)
      for (let n = trimmed.length; n < head.length; n++) replaceJoin(editor, 0);
    head = trimmed;
  }
  editor.setText(head);
  editor.insertLines(editor.cursor.line + 1, [newIndent + rest]);
  editor.cursor.line++;
  editor.cursor.col = newIndent.length;
  s.didAutoindent = autoindent;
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
  const replace = replacing(editor);

  if (cursor.col === 0) {
    // Join with the previous line.
    const startLine = s.start.line;
    if (cursor.line === startLine) {
      const lnum = cursor.line + 1;
      editor.uSave(lnum - 2, lnum + 1);
      s.start = {
        line: s.start.line - 1,
        col: byteLength(editor.lines[s.start.line - 1] ?? ""),
      };
    }
    let cc = replace ? replacePopIfNul(editor) : -1;
    if (replace && cursor.line <= startLine) {
      // Before where Replace mode started: only move the cursor.
      dec(editor.lines, cursor);
    } else {
      const prev = editor.lines[cursor.line - 1] ?? "";
      editor.moveMarks(cursor.line, 0, -1, byteLength(prev));
      editor.setText(prev + editor.text, cursor.line - 1);
      editor.deleteLines(cursor.line, 1);
      cursor.line--;
      cursor.col = prev.length;
      if (replace) {
        // Put back the blanks the line break removed.
        while (cc > 0) {
          const col = cursor.col;
          replacePopChar(editor);
          cursor.col = col;
          cc = replacePopIfNul(editor);
        }
        replacePopIns(editor);
      }
    }
    s.didAutoindent = false;
  } else {
    let mincol = 0;
    if (initialMode === "line" && editor.options.autoindent) {
      const firstNonBlank = indentLength(editor.text);
      if (firstNonBlank < cursor.col) mincol = firstNonBlank;
    }
    if (initialMode === "char" && inIndent && editor.options.smarttab) {
      deleteToShiftwidth(editor);
    } else {
      deleteBackward(editor, initialMode, mincol);
    }
  }

  if (editor.inBytes(editor.cursor).col <= 1) s.didAutoindent = false;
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
  const s = session(editor);
  while (cursor.col > spaceCol) {
    cursor.col = prevCol(editor.text, cursor.col);
    if (!replacing(editor)) deleteChar(editor);
    else if (
      cursor.line !== s.start.line ||
      editor.inBytes(editor.cursor).col >= s.start.col
    )
      replaceDoBs(editor);
  }
  for (; spaceVcol < wantVcol; spaceVcol++) {
    followDeletion(editor);
    insertText(editor, " ");
    if (replacing(editor)) pushReplace(editor, null);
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
    backspaceChar(editor);
    if (mode === "char") break;
  } while (
    cursor.col > mincol &&
    (cursor.line !== s.startOrig.line ||
      editor.inBytes(editor.cursor).col !== s.startOrig.col)
  );
}

/**
 * `<Tab>`: Neovim's `ins_tab`. With 'smarttab' a tab in the indent goes to
 * the next 'shiftwidth' multiple, elsewhere to the next 'tabstop' multiple.
 * Spaces make up the gap, and without 'expandtab' they become tabs again.
 */
function tab(editor: Editor): void {
  const { tabstop, shiftwidth, expandtab, smarttab } = editor.options;
  const inIndent = smarttab && editor.inIndent();
  if (!expandtab && !(inIndent && shiftwidth !== tabstop)) {
    typeChar(editor, "\t");
    return;
  }
  beforeChange(editor);
  session(editor).didAutoindent = false;
  const step = inIndent ? shiftwidth : tabstop;
  let temp = step - (editor.virtcol() % step);
  // In Replace mode only the first space replaces a character.
  insChar(editor, " ");
  while (--temp > 0) {
    insertText(editor, " ");
    if (replacing(editor)) pushReplace(editor, null);
  }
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
  // Replace mode leaves the blanks before where it started alone.
  if (replacing(editor) && cursor.line === s.start.line) {
    const bytes = byteLength(line.slice(0, col));
    if (bytes < s.start.col) col += s.start.col - bytes;
  }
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
  let replOff = 0;
  for (; vcol < wantVcol && blanks[col] === " "; col++) {
    vcol++;
    replOff++;
  }
  const removed = cursor.col - col;
  editor.setText(blanks.slice(0, col).join("") + line.slice(cursor.col));
  cursor.col = col;
  if (replacing(editor))
    for (let n = 0; n < removed; n++) replaceJoin(editor, replOff);
}

/** `<C-g>u`: close the undo block; the next change starts a new one. */
function breakUndo(editor: Editor): void {
  const s = session(editor);
  editor.uSync();
  s.needUndo = true;
  s.updateStartOrig = false;
  s.start = editor.inBytes(editor.cursor);
}

/** `<Esc>`: Neovim's `ins_esc` and `stop_insert`. */
function escape(editor: Editor): void {
  const s = session(editor);
  // A count replays the typed keys in a loop, not by recursion, so a large
  // count cannot overflow the stack.
  if (s.repeat > 0 && !s.replaying) {
    s.replaying = true;
    const keys = redoInsertKeys([...s.redoPrefix, ...s.typed]);
    while (s.repeat > 0) {
      s.repeat--;
      // Neovim replays the keys, and then an `<Esc>`, through the stuff
      // buffer, checking the window before each.
      for (const key of keys) {
        insertCheck(editor);
        insertKey(editor, key);
      }
      insertCheck(editor);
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
  editor.replaceStack = [];
  if (s.block) finishBlockInsert(editor, s.block, s.start, s.startOrig);
  // The command that started insert mode ends now (`normal_finish_command`).
  editor.checkPcmark();
  // `.` repeats the command with the keys typed. `r<CR>` has no `<Esc>`.
  editor.redo = [
    ...s.redoPrefix,
    ...s.typed,
    ...(s.command === "r" ? [] : ["<Esc>"]),
  ];
  if (editor.typed) editor.uSync();
}

/**
 * Neovim's `start_redo_ins`: the keys after the first insert command in
 * `redo`, after a line break for `o` and `O`. It takes the first of
 * `AaIiRrOo` it finds, so with a register named before a Visual mode `A`
 * (`"aA`), the name is taken for the command and the rest is typed too.
 */
function redoInsertKeys(redo: readonly Key[]): Key[] {
  const at = redo.findIndex((key) => "AaIiRrOo".includes(key) && key !== "");
  if (at < 0) return [];
  const command = redo[at];
  const prefix: Key[] = command === "o" || command === "O" ? ["<NL>"] : [];
  return [...prefix, ...redo.slice(at + 1)];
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
  if (s.ctrlR !== null) {
    const literally = s.ctrlR;
    if (
      literally === "" &&
      (key === "<C-r>" || key === "<C-o>" || key === "<C-p>")
    ) {
      s.ctrlR = key;
      return;
    }
    s.ctrlR = null;
    insertRegister(editor, key, literally);
    if (!s.replaying) updateInsertCurswant(editor);
    return;
  }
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
      s.didBackspace = backspace(editor, "char");
      if (s.didBackspace) record();
      break;
    case "<C-w>":
      // Only Neovim maps `<C-w>`; `defaults.vim` maps just `<C-u>`.
      if (!s.replaying && !editor.stuffed && editor.options.flavor === "neovim")
        breakUndo(editor);
      s.didBackspace = backspace(editor, "word");
      if (s.didBackspace) record();
      break;
    case "<C-u>":
      if (!s.replaying && !editor.stuffed) breakUndo(editor);
      s.didBackspace = backspace(editor, "line");
      if (s.didBackspace) record();
      break;
    case "<Tab>":
      record();
      tab(editor);
      break;
    case "<C-r>":
      s.ctrlR = "";
      return;
    default:
      if (!isPrintable(key)) return;
      record();
      typeChar(editor, key);
  }
  // A replay only needs the column after its last key (see `escape`).
  if (!s.replaying) updateInsertCurswant(editor);
}

/**
 * `<C-r>{reg}` and `<C-r><C-r>{reg}`: Neovim's `ins_reg` and `insert_reg`.
 * The register's text is typed, line breaks and all, from the stuff buffer,
 * so `.` repeats the text rather than the `<C-r>`; with `<C-r><C-r>` its
 * control characters are inserted as they are. `"-` is put instead (see
 * `putSmallDelete`), unless it holds a block, which is typed. `<C-r><C-o>`
 * and `<C-r><C-p>` are not supported and insert nothing.
 */
function insertRegister(
  editor: Editor,
  key: Key,
  literally: "" | "<C-r>" | "<C-o>" | "<C-p>",
): void {
  if (!isPrintable(key) || !isRegisterChar(key)) return;
  if (literally === "<C-o>" || literally === "<C-p>") return;
  const register = putRegister(editor, key);
  if (key === "_" || !register) return;
  if (key === "-" && register.type !== "block") {
    putSmallDelete(editor, register);
    return;
  }
  const keys: Key[] = [];
  register.lines.forEach((line, i) => {
    for (const typed of textKeys(line, literally === "<C-r>")) keys.push(typed);
    if (register.type === "line" || i < register.lines.length - 1)
      keys.push("<NL>");
  });
  editor.stuffQueue = [...editor.stuffQueue, ...keys];
}

/**
 * `<C-r>-`: Neovim's `insert_reg` puts the small delete register rather
 * than typing it, leaving the cursor after the text, and `.` puts it again.
 * In Replace mode it first deletes as many characters as the first line
 * has, and those do not come back with `<BS>`. Like Neovim, it puts the
 * whole register once for each of its lines, and types a line break
 * between them, and after the last for whole lines.
 */
function putSmallDelete(editor: Editor, register: Register): void {
  const s = session(editor);
  const cursor = editor.cursor;
  const first = register.lines[0] ?? "";
  register.lines.forEach((_, i) => {
    let forward = false;
    if (editor.mode === "replace") {
      editor.uSaveCursor();
      // Neovim's `del_chars` with `fixpos`.
      const line = editor.text;
      let end = cursor.col;
      for (
        let k = 0;
        k < first.length && end < line.length;
        k = nextCol(first, k)
      )
        end = nextCol(line, end);
      if (end > cursor.col) {
        editor.setText(line.slice(0, cursor.col) + line.slice(end));
        if (end >= line.length && cursor.col > 0)
          cursor.col = prevCol(line, cursor.col);
      }
      // Neovim's `oneright` fails on the last character.
      forward = nextCol(editor.text, cursor.col) >= editor.text.length;
    }
    if (!s.replaying) s.typed = [...s.typed, "<C-r>", "-"];
    putCursorEnd(editor, register, forward);
    if (register.type === "line" || i < register.lines.length - 1)
      editor.stuffQueue = [...editor.stuffQueue, "<NL>"];
  });
}

/**
 * Neovim's `do_put` with `PUT_CURSEND`, in insert mode: the cursor ends up
 * just after the text, or on the line below whole lines.
 */
function putCursorEnd(
  editor: Editor,
  register: Register,
  forward: boolean,
): void {
  const cursor = editor.cursor;
  const y = register.lines;
  editor.uSave(cursor.line + 1, cursor.line + 2);
  if (register.type === "line") {
    const at = forward ? cursor.line + 1 : cursor.line;
    if (editor.lineCount === 1 && editor.text === "") editor.uSave(0, 2);
    else editor.uSave(at, at + 1);
    editor.insertLines(at, y);
    cursor.line = at + y.length;
    cursor.col = 0;
    return;
  }
  editor.uSaveCursor();
  let col = cursor.col;
  if (forward && col < editor.text.length) col = nextCol(editor.text, col);
  const line = editor.text;
  const before = line.slice(0, col);
  const after = line.slice(col);
  const last = y[y.length - 1] ?? "";
  if (y.length === 1) {
    editor.setText(before + last + after);
    cursor.col = col + last.length;
    return;
  }
  editor.setText(before + (y[0] ?? ""));
  editor.insertLines(cursor.line + 1, [...y.slice(1, -1), last + after]);
  cursor.line += y.length - 1;
  cursor.col = last.length;
}

/** In insert mode the wanted column follows the cursor after every key. */
function updateInsertCurswant(editor: Editor): void {
  editor.curswant = editor.virtcol();
  editor.setCurswant = false;
}
