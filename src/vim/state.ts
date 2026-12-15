import type { Key } from "./keys";
import type { LastFind } from "./motions";

export type Mode = "normal" | "insert";

/** A zero-based position. `col` is a JavaScript string index into the line. */
export interface Position {
  readonly line: number;
  readonly col: number;
}

/**
 * Saved lines of one undo entry, as in Neovim's `u_entry_T`: lines `top + 1`
 * up to `bot - 1` (1-based) held `lines` before the change.
 */
export interface UndoEntry {
  readonly top: number;
  /**
   * Line just below the entry. 0 means the end of the buffer; null means it
   * is still being computed from the line count (Neovim's `uh_getbot_entry`).
   */
  readonly bot: number | null;
  readonly lines: readonly string[];
  /** Line count when the entry was saved, used while `bot` is null. */
  readonly lcount: number;
}

/** One undoable change (Neovim's `u_header_T`). */
export interface UndoHeader {
  /** Entries, newest first. */
  readonly entries: readonly UndoEntry[];
  /** Cursor when the change started (Neovim's `uh_cursor`). */
  readonly cursor: Position;
}

export interface UndoHistory {
  /** Changes that can be undone, oldest first. */
  readonly done: readonly UndoHeader[];
  /** Changes that can be redone, most recently undone last. */
  readonly undone: readonly UndoHeader[];
  /** The change in progress, until it is synced into `done`. */
  readonly open: UndoHeader | null;
}

export type InsertCommand = "i" | "a" | "I" | "A" | "o" | "O";

export interface InsertSession {
  readonly command: InsertCommand;
  /** How many more times the typed text is inserted after this one. */
  readonly repeat: number;
  /** Keys typed in this insert, replayed for a count. */
  readonly typed: readonly Key[];
  /** True while a count replays `typed`. */
  readonly replaying: boolean;
  /**
   * Neovim's `Insstart`. Its `col` is a UTF-8 byte offset, as in Neovim: it
   * is compared with the cursor after the text before it may have changed,
   * and Neovim compares bytes.
   */
  readonly start: Position;
  /** Neovim's `Insstart_orig`, where `<C-w>` and `<C-u>` stop (byte `col`). */
  readonly startOrig: Position;
  /** Neovim's `update_Insstart_orig`. */
  readonly updateStartOrig: boolean;
  /** The current line holds only an automatic indent so far. */
  readonly didAutoindent: boolean;
  /** The next change starts a new undo block (Neovim's `ins_need_undo`). */
  readonly needUndo: boolean;
}

/** Indent options, named and behaving as in Neovim. */
export interface EditorOptions {
  /** Width of a tab character. */
  readonly tabstop: number;
  /** Width of one indent level, used by `<Tab>` and `<BS>` in the indent. */
  readonly shiftwidth: number;
  /** Indent with spaces only, so `<Tab>` inserts spaces. */
  readonly expandtab: boolean;
}

export interface EditorState {
  readonly options: EditorOptions;
  readonly lines: readonly string[];
  readonly cursor: Position;
  readonly mode: Mode;
  /** Desired virtual column for `j` and `k`. `MAXCOL` sticks to line ends. */
  readonly curswant: number;
  /** Recompute `curswant` from the cursor before the next normal command. */
  readonly setCurswant: boolean;
  /** Keys of a normal-mode command typed so far, such as `2g` or `f`. */
  readonly pending: readonly Key[];
  readonly lastFind: LastFind | null;
  readonly insert: InsertSession | null;
  readonly undo: UndoHistory;
}
