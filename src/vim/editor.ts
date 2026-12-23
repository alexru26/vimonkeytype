/**
 * The mutable working copy of an `EditorState` that commands operate on. The
 * public API copies a state into an `Editor`, applies one key and freezes the
 * result back into a new state, so callers only ever see immutable states.
 */
import type { Key } from "./keys";
import { isBefore, type LastFind, type Pos } from "./motions";
import type {
  EditorOptions,
  EditorState,
  InsertSession,
  Mode,
  Position,
  Registers,
  UndoEntry,
  TabCursor,
  UndoHeader,
  VisualMode,
  VisualState,
} from "./state";
import {
  byteLength,
  MAXCOL,
  charAt,
  charStart,
  colForVcol,
  cursorVcol,
  indentLength,
  isWhite,
  lastCol,
} from "./text";

/**
 * Neovim's defaults, in a window 16 rows high: 'tabstop' and 'shiftwidth' 8,
 * no 'expandtab', and no 'commentstring', as for a buffer without a filetype.
 */
export const NEOVIM_OPTIONS: EditorOptions = {
  flavor: "neovim",
  tabstop: 8,
  shiftwidth: 8,
  expandtab: false,
  autoindent: true,
  smarttab: true,
  startofline: false,
  joinspaces: false,
  formatoptions: "tcqj",
  scrolloff: 0,
  height: 16,
  commentstring: "",
};

/** Vim's defaults with `defaults.vim`, in a window 16 rows high. */
export const VIM_OPTIONS: EditorOptions = {
  ...NEOVIM_OPTIONS,
  flavor: "vim",
  autoindent: false,
  smarttab: false,
  startofline: true,
  joinspaces: true,
  formatoptions: "tcq",
  scrolloff: 5,
};

/**
 * The options of a flavor, with some of them changed. The flavor's defaults
 * fill in whatever `options` leaves out.
 */
export function flavorOptions(
  options: Partial<EditorOptions> = {},
): EditorOptions {
  const base = options.flavor === "vim" ? VIM_OPTIONS : NEOVIM_OPTIONS;
  return { ...base, ...options };
}

type MutableInsert = { -readonly [K in keyof InsertSession]: InsertSession[K] };
type MutableVisual = { -readonly [K in keyof VisualState]: VisualState[K] };

/** No selection now or before. */
const NO_VISUAL: VisualState = {
  anchor: null,
  last: null,
  size: null,
  redo: null,
  startVcol: 0,
  endVcol: 0,
};

export function isVisualMode(mode: Mode): mode is VisualMode {
  return mode === "visual" || mode === "visual-line" || mode === "visual-block";
}

export class Editor {
  readonly options: EditorOptions;
  lines: string[];
  cursor: Pos;
  mode: Mode;
  visual: MutableVisual;
  curswant: number;
  tab: TabCursor | null;
  setCurswant: boolean;
  pending: Key[];
  lastFind: LastFind | null;
  insert: MutableInsert | null;
  done: UndoHeader[];
  undone: UndoHeader[];
  open: UndoHeader | null;
  registers: Registers;
  redo: readonly Key[] | null;
  emptyBuffer: boolean;
  replaceStack: readonly (string | null)[];
  /**
   * Keys are being replayed by `.` (Neovim's `KeyStuffed`): they are not
   * mapped, do not sync undo and do not change the last `f` search.
   */
  stuffed = false;
  /**
   * `.` is repeating a change made in Visual mode, on as much text as that
   * one changed (Neovim's `redo_VIsual_busy`).
   */
  redoingVisual = false;
  /** `.` is repeating `P` on a selection, which deletes into no register. */
  blackHole = false;
  /**
   * A command failed and flushed the keys still to be replayed (Neovim's
   * `beep_flush`).
   */
  flushed = false;

  constructor(state: EditorState) {
    this.options = state.options;
    this.lines = [...state.lines];
    this.cursor = { ...state.cursor };
    this.mode = state.mode;
    this.visual = { ...state.visual };
    this.curswant = state.curswant;
    this.tab = state.tab;
    this.setCurswant = state.setCurswant;
    this.pending = [...state.pending];
    this.lastFind = state.lastFind;
    this.insert = state.insert ? { ...state.insert } : null;
    this.done = [...state.undo.done];
    this.undone = [...state.undo.undone];
    this.open = state.undo.open;
    this.registers = state.registers;
    this.redo = state.redo;
    this.emptyBuffer = state.emptyBuffer;
    this.replaceStack = state.replaceStack;
  }

  toState(): EditorState {
    return {
      options: this.options,
      lines: this.lines,
      cursor: { line: this.cursor.line, col: this.cursor.col },
      mode: this.mode,
      visual: { ...this.visual },
      curswant: this.curswant,
      tab: this.tab,
      setCurswant: this.setCurswant,
      pending: this.pending,
      lastFind: this.lastFind,
      insert: this.insert ? { ...this.insert } : null,
      undo: { done: this.done, undone: this.undone, open: this.open },
      registers: this.registers,
      redo: this.redo,
      emptyBuffer: this.emptyBuffer,
      replaceStack: this.replaceStack,
    };
  }

  /** Insert or Replace mode, where the cursor may sit after the last character. */
  get inserting(): boolean {
    return this.mode === "insert" || this.mode === "replace";
  }

  /** The cursor may sit on the end of the line, after its last character. */
  get pastEnd(): boolean {
    return this.inserting || isVisualMode(this.mode);
  }

  /** The cursor line. */
  get text(): string {
    return this.lines[this.cursor.line] ?? "";
  }

  get lineCount(): number {
    return this.lines.length;
  }

  /** Replaces a line (Neovim's `ml_replace`). */
  setText(text: string, line = this.cursor.line): void {
    this.lines[line] = text;
    this.emptyBuffer = false;
  }

  /** `pos` with its column in UTF-8 bytes, as Neovim keeps it. */
  inBytes({ line, col }: Position): Position {
    return {
      line,
      col: byteLength((this.lines[line] ?? "").slice(0, col)),
    };
  }

  /** Remembers a Visual area for `gv`. */
  saveArea(
    mode: VisualMode,
    start: Position,
    end: Position,
    curswant: number,
  ): void {
    this.visual.last = {
      mode,
      start: this.inBytes(start),
      end: this.inBytes(end),
      curswant,
    };
  }

  /**
   * Neovim's `mark_adjust` for the last Visual area: lines `line` up to
   * `line + count - 1` were deleted, then `added` lines put in their place.
   * A mark in a deleted line moves to where the first one was.
   */
  adjustMarks(line: number, count: number, added: number): void {
    const last = this.visual.last;
    if (!last || count === added) return;
    const move = (pos: Position): Position => {
      if (pos.line < line) return pos;
      if (pos.line < line + count) return { line, col: pos.col };
      return { line: pos.line + added - count, col: pos.col };
    };
    this.visual.last = {
      ...last,
      start: move(last.start),
      end: move(last.end),
    };
  }

  /**
   * Neovim's `mark_col_adjust` for the last Visual area: text of line `line`
   * from column `col` moved `lines` lines down and `cols` columns right, with
   * `removed` blanks taken out before it. Columns are in UTF-8 bytes.
   */
  moveMarks(
    line: number,
    col: number,
    lines: number,
    cols: number,
    removed = 0,
  ): void {
    const last = this.visual.last;
    if (!last) return;
    const move = (pos: Position): Position => {
      if (pos.line !== line || pos.col < col) return pos;
      let to = pos.col + cols;
      if (cols < 0 && pos.col <= -cols) to = 0;
      else if (pos.col < removed) to = cols + removed;
      return { line: pos.line + lines, col: to };
    };
    this.visual.last = {
      ...last,
      start: move(last.start),
      end: move(last.end),
    };
  }

  /** Inserts lines before line `at` (Neovim's `ml_append` after `at - 1`). */
  insertLines(at: number, texts: readonly string[]): void {
    if (texts.length === 0) return;
    this.lines.splice(at, 0, ...texts);
    this.emptyBuffer = false;
    this.adjustMarks(at, 0, texts.length);
  }

  /**
   * Deletes `count` lines from line `at` (Neovim's `ml_delete`). Deleting
   * the last line leaves one empty line and marks the buffer empty.
   */
  deleteLines(at: number, count: number): void {
    if (count <= 0) return;
    this.lines.splice(at, count);
    if (this.lines.length === 0) {
      this.lines.push("");
      this.emptyBuffer = true;
    }
    this.adjustMarks(at, count, 0);
  }

  /** A failed command: keys still waiting to be replayed are dropped. */
  beepFlush(): void {
    this.flushed = true;
  }

  /** The character under the cursor, or "" on the end of the line. */
  gchar(): string {
    return charAt(this.text, this.cursor.col);
  }

  /** Cursor virtual column, as Neovim computes it for `w_curswant`. */
  virtcol(): number {
    return cursorVcol(
      this.text,
      this.cursor.col,
      this.options.tabstop,
      this.inserting || this.atOrBeforeAnchor(),
    );
  }

  /**
   * In Visual mode the cursor is drawn on the first cell of a tab, not the
   * last, when it is not after the start of the selection.
   */
  private atOrBeforeAnchor(): boolean {
    const anchor = this.visual.anchor;
    return anchor !== null && !isBefore(anchor, this.cursor);
  }

  /** Neovim's `update_curswant`. */
  updateCurswant(): void {
    const { line, col } = this.cursor;
    const tab = this.tab;
    if (this.gchar() !== "\t") this.tab = null;
    else if (tab?.line !== line || tab.col !== col || tab.text !== this.text)
      this.tab = { line, col, text: this.text, vcol: this.virtcol() };
    if (this.setCurswant) {
      this.curswant = this.tab?.vcol ?? this.virtcol();
      this.setCurswant = false;
    }
  }

  /** Neovim's `coladvance`: put the cursor on virtual column `wcol`. */
  coladvance(wcol: number): void {
    this.cursor.col = colForVcol(
      this.text,
      wcol,
      this.options.tabstop,
      this.pastEnd,
    );
  }

  /**
   * Neovim's `beginline(BL_SOL | BL_FIX)`: the desired column with
   * 'nostartofline', otherwise the first non-blank.
   */
  beginlineSol(): void {
    if (this.options.startofline) this.beginlineWhite(true);
    else this.coladvance(this.curswant);
  }

  /**
   * Neovim's `beginline(BL_WHITE)` (`fix` false) or `beginline(BL_WHITE |
   * BL_FIX)`: the first non-blank, but with `fix` not past the last character
   * of an all-blank line.
   */
  beginlineWhite(fix: boolean): void {
    const text = this.text;
    let col = 0;
    while (isWhite(text.charAt(col)) && !(fix && col + 1 >= text.length)) col++;
    this.cursor.col = col;
    this.setCurswant = true;
  }

  /** Neovim's `check_cursor`: keep the cursor on a valid character. */
  checkCursor(): void {
    this.cursor.line = Math.min(
      Math.max(this.cursor.line, 0),
      this.lineCount - 1,
    );
    const text = this.text;
    const max = this.pastEnd ? text.length : lastCol(text);
    this.cursor.col = charStart(
      text,
      Math.min(Math.max(this.cursor.col, 0), max),
    );
  }

  /** True when the cursor is inside the line's leading whitespace. */
  inIndent(): boolean {
    return indentLength(this.text) >= this.cursor.col;
  }

  /**
   * Neovim's `u_savecommon(top, bot, newbot)`, with 1-based line numbers:
   * lines `top + 1` up to `bot - 1` are about to change. `newbot` is the
   * line below them once the change is done, when the caller knows it, and
   * 0 otherwise. Starts a new undo header when none is open and adds an
   * entry to the open one otherwise.
   */
  uSave(
    top: number,
    bot: number,
    newbot = 0,
    cursor = this.inBytes(this.cursor),
  ): void {
    const size = bot - top - 1;
    const lineCount = this.lineCount;
    if (!this.open) {
      this.open = {
        entries: [],
        cursor,
        emptyBuffer: this.emptyBuffer,
        visual: this.visual.last,
      };
      this.undone = [];
    } else {
      if (size === 1 && this.reuseEntry(top, bot, newbot)) return;
      this.uGetbot();
    }
    const entry: UndoEntry = {
      top,
      bot: newbot !== 0 ? newbot : bot > lineCount ? 0 : null,
      lines: this.lines.slice(top, top + size),
      lcount: lineCount,
    };
    this.open = { ...this.open, entries: [entry, ...this.open.entries] };
  }

  /**
   * Neovim's `u_savedel`: `count` lines from 1-based `lnum` are about to be
   * deleted. `cursor` is where undo goes back to, in bytes.
   */
  uSaveDel(lnum: number, count: number, cursor?: Position): void {
    const newbot = count === this.lineCount ? 2 : lnum;
    this.uSave(lnum - 1, lnum + count, newbot, cursor);
  }

  /**
   * Saving a single line that one of the last ten entries already holds
   * reuses that entry, as long as no lines were added or deleted since.
   */
  private reuseEntry(top: number, bot: number, newbot: number): boolean {
    const entries = this.open?.entries ?? [];
    const lineCount = this.lineCount;
    for (let i = 0; i < 10 && i < entries.length; i++) {
      const uep = entries[i];
      if (!uep) break;
      const size = uep.lines.length;
      const linesChanged =
        uep.bot === null
          ? uep.lcount !== lineCount
          : uep.top + size + 1 !== (uep.bot === 0 ? lineCount + 1 : uep.bot);
      if (
        linesChanged ||
        (size > 1 && top >= uep.top && top + 2 <= uep.top + size + 1)
      ) {
        return false;
      }
      if (size === 1 && uep.top === top) {
        if (i > 0) this.uGetbot();
        const reused: UndoEntry = {
          ...uep,
          bot: newbot !== 0 ? newbot : bot > lineCount ? 0 : null,
          lcount: lineCount,
        };
        const rest = (this.open?.entries ?? []).filter((e) => e !== uep);
        this.open = {
          cursor: this.open?.cursor ?? this.inBytes(this.cursor),
          emptyBuffer: this.open?.emptyBuffer ?? false,
          visual: this.open?.visual ?? null,
          entries: [reused, ...rest],
        };
        return true;
      }
    }
    return false;
  }

  /** Neovim's `u_getbot`: fix the bottom of the entry still computing it. */
  private uGetbot(): void {
    if (!this.open) return;
    const lineCount = this.lineCount;
    const entries = this.open.entries.map((e) =>
      e.bot === null
        ? { ...e, bot: e.top + e.lines.length + 1 + (lineCount - e.lcount) }
        : e,
    );
    this.open = { ...this.open, entries };
  }

  /** Neovim's `u_save_cursor`: the cursor line is about to change. */
  uSaveCursor(): void {
    const lnum = this.cursor.line + 1;
    this.uSave(lnum - 1, lnum + 1);
  }

  /** Neovim's `u_sync`: close the open undo header. */
  uSync(): void {
    if (!this.open) return;
    this.uGetbot();
    this.done.push(this.open);
    this.open = null;
  }
}

/** A fresh state in normal mode, with the initial text not undoable. */
export function createState(
  lines: readonly string[],
  cursor: Position,
  changed: Partial<EditorOptions> = {},
): EditorState {
  if (lines.length === 0) throw new Error("A buffer has at least one line");
  const options = flavorOptions(changed);
  for (const name of ["tabstop", "shiftwidth", "height"] as const) {
    const value = options[name];
    if (!Number.isInteger(value) || value < 1)
      throw new Error(`'${name}' must be a positive integer, not ${value}`);
  }
  if (!Number.isInteger(options.scrolloff) || options.scrolloff < 0)
    throw new Error(
      `'scrolloff' must not be negative, not ${options.scrolloff}`,
    );
  const editor = new Editor({
    options,
    lines,
    cursor,
    mode: "normal",
    visual: NO_VISUAL,
    curswant: 0,
    tab: null,
    setCurswant: true,
    pending: [],
    lastFind: null,
    insert: null,
    undo: { done: [], undone: [], open: null },
    registers: { values: {}, previous: null },
    redo: null,
    emptyBuffer: false,
    replaceStack: [],
  });
  const line = lines[cursor.line];
  if (line === undefined) {
    throw new Error(`Cursor line ${cursor.line} is outside the buffer`);
  }
  editor.checkCursor();
  return editor.toState();
}

export { MAXCOL };
