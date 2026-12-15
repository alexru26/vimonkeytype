/**
 * The mutable working copy of an `EditorState` that commands operate on. The
 * public API copies a state into an `Editor`, applies one key and freezes the
 * result back into a new state, so callers only ever see immutable states.
 */
import type { Key } from "./keys";
import type { LastFind, Pos } from "./motions";
import type {
  EditorOptions,
  EditorState,
  InsertSession,
  Mode,
  Position,
  UndoEntry,
  UndoHeader,
} from "./state";
import {
  MAXCOL,
  charAt,
  charStart,
  colForVcol,
  cursorVcol,
  indentLength,
  isWhite,
  lastCol,
} from "./text";

/** Neovim's defaults: 'tabstop' and 'shiftwidth' 8, no 'expandtab'. */
export const NEOVIM_OPTIONS: EditorOptions = {
  tabstop: 8,
  shiftwidth: 8,
  expandtab: false,
};

type MutableInsert = { -readonly [K in keyof InsertSession]: InsertSession[K] };

export class Editor {
  readonly options: EditorOptions;
  lines: string[];
  cursor: Pos;
  mode: Mode;
  curswant: number;
  setCurswant: boolean;
  pending: Key[];
  lastFind: LastFind | null;
  insert: MutableInsert | null;
  done: UndoHeader[];
  undone: UndoHeader[];
  open: UndoHeader | null;

  constructor(state: EditorState) {
    this.options = state.options;
    this.lines = [...state.lines];
    this.cursor = { ...state.cursor };
    this.mode = state.mode;
    this.curswant = state.curswant;
    this.setCurswant = state.setCurswant;
    this.pending = [...state.pending];
    this.lastFind = state.lastFind;
    this.insert = state.insert ? { ...state.insert } : null;
    this.done = [...state.undo.done];
    this.undone = [...state.undo.undone];
    this.open = state.undo.open;
  }

  toState(): EditorState {
    return {
      options: this.options,
      lines: this.lines,
      cursor: { line: this.cursor.line, col: this.cursor.col },
      mode: this.mode,
      curswant: this.curswant,
      setCurswant: this.setCurswant,
      pending: this.pending,
      lastFind: this.lastFind,
      insert: this.insert ? { ...this.insert } : null,
      undo: { done: this.done, undone: this.undone, open: this.open },
    };
  }

  /** The cursor line. */
  get text(): string {
    return this.lines[this.cursor.line] ?? "";
  }

  get lineCount(): number {
    return this.lines.length;
  }

  setText(text: string, line = this.cursor.line): void {
    this.lines[line] = text;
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
      this.mode === "insert",
    );
  }

  /** Neovim's `update_curswant`. */
  updateCurswant(): void {
    if (this.setCurswant) {
      this.curswant = this.virtcol();
      this.setCurswant = false;
    }
  }

  /** Neovim's `coladvance`: put the cursor on virtual column `wcol`. */
  coladvance(wcol: number): void {
    this.cursor.col = colForVcol(
      this.text,
      wcol,
      this.options.tabstop,
      this.mode === "insert",
    );
  }

  /** Neovim's `beginline(BL_SOL | BL_FIX)` with 'nostartofline'. */
  beginlineSol(): void {
    this.coladvance(this.curswant);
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
    const max = this.mode === "insert" ? text.length : lastCol(text);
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
   * Neovim's `u_save(top, bot)`, with 1-based line numbers: lines `top + 1`
   * up to `bot - 1` are about to change. Starts a new undo header when none
   * is open and adds an entry to the open one otherwise.
   */
  uSave(top: number, bot: number): void {
    const size = bot - top - 1;
    const lineCount = this.lineCount;
    if (!this.open) {
      this.open = { entries: [], cursor: { ...this.cursor } };
      this.undone = [];
    } else {
      if (size === 1 && this.reuseEntry(top, bot)) return;
      this.uGetbot();
    }
    const entry: UndoEntry = {
      top,
      bot: bot > lineCount ? 0 : null,
      lines: this.lines.slice(top, top + size),
      lcount: lineCount,
    };
    this.open = { ...this.open, entries: [entry, ...this.open.entries] };
  }

  /**
   * Saving a single line that one of the last ten entries already holds
   * reuses that entry, as long as no lines were added or deleted since.
   */
  private reuseEntry(top: number, bot: number): boolean {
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
          bot: bot > lineCount ? 0 : null,
          lcount: lineCount,
        };
        const rest = (this.open?.entries ?? []).filter((e) => e !== uep);
        this.open = {
          cursor: this.open?.cursor ?? this.cursor,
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
  options: EditorOptions = NEOVIM_OPTIONS,
): EditorState {
  if (lines.length === 0) throw new Error("A buffer has at least one line");
  for (const name of ["tabstop", "shiftwidth"] as const) {
    const value = options[name];
    if (!Number.isInteger(value) || value < 1)
      throw new Error(`'${name}' must be a positive integer, not ${value}`);
  }
  const editor = new Editor({
    options: { ...options },
    lines,
    cursor,
    mode: "normal",
    curswant: 0,
    setCurswant: true,
    pending: [],
    lastFind: null,
    insert: null,
    undo: { done: [], undone: [], open: null },
  });
  const line = lines[cursor.line];
  if (line === undefined) {
    throw new Error(`Cursor line ${cursor.line} is outside the buffer`);
  }
  editor.checkCursor();
  return editor.toState();
}

export { MAXCOL };
