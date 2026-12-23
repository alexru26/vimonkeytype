import type { Key } from "./keys";
import type { LastFind } from "./motions";

/** Visual mode by character, by line or by block (`v`, `V`, `<C-v>`). */
export type VisualMode = "visual" | "visual-line" | "visual-block";

export type Mode = "normal" | "insert" | "replace" | VisualMode;

/** A zero-based position. `col` is a JavaScript string index into the line. */
export interface Position {
  readonly line: number;
  readonly col: number;
}

/**
 * The last Visual area, which `gv` selects again (Neovim's `b_visual`).
 * `start` is where the selection began and `end` where the cursor was. Their
 * columns are UTF-8 bytes, as Neovim keeps them when the text changes.
 */
export interface VisualArea {
  readonly mode: VisualMode;
  readonly start: Position;
  readonly end: Position;
  readonly curswant: number;
}

/**
 * The size of a Visual area that was operated on, to select or change the
 * same amount of text again.
 */
export interface VisualSize {
  readonly mode: VisualMode;
  readonly lineCount: number;
  /**
   * How many columns wide the area was, or the column it ended in when it
   * covered several lines charwise. `MAXCOL` for one up to the line ends.
   */
  readonly vcol: number;
}

/** What `.` needs to repeat a Visual mode change (Neovim's `redo_VIsual`). */
export interface VisualRedo extends VisualSize {
  readonly count0: number;
  /** The change was `g<C-a>` or `g<C-x>`. */
  readonly sequential: boolean;
}

export interface VisualState {
  /** Where the selection started (Neovim's `VIsual`), or null without one. */
  readonly anchor: Position | null;
  readonly last: VisualArea | null;
  /** The size `1v` selects (Neovim's `resel_VIsual_*`). */
  readonly size: VisualSize | null;
  readonly redo: VisualRedo | null;
  /**
   * Neovim's `oap->start_vcol` and `oap->end_vcol`, which keep their values
   * from an earlier operator when one does not set them.
   */
  readonly startVcol: number;
  readonly endVcol: number;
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
  /**
   * Cursor when the change started (Neovim's `uh_cursor`). The column is in
   * UTF-8 bytes, as it can be used on another line than it was saved on.
   */
  readonly cursor: Position;
  /** The buffer was empty before the change (Neovim's `UH_EMPTYBUF`). */
  readonly emptyBuffer: boolean;
  /** The last Visual area before the change (Neovim's `uh_visual`). */
  readonly visual: VisualArea | null;
}

export interface UndoHistory {
  /** Changes that can be undone, oldest first. */
  readonly done: readonly UndoHeader[];
  /** Changes that can be redone, most recently undone last. */
  readonly undone: readonly UndoHeader[];
  /** The change in progress, until it is synced into `done`. */
  readonly open: UndoHeader | null;
}

/**
 * The command that started insert or Replace mode: `c` for the change
 * operator, `R` for Replace mode and `r` for `r<CR>`.
 */
export type InsertCommand = "i" | "a" | "I" | "A" | "o" | "O" | "c" | "R" | "r";

/**
 * An insert on every line of a block (`I`, `A` and `c` in Visual block mode).
 * It is typed on the first line and copied to the others on leaving insert
 * mode, so this keeps what Neovim's `op_insert` and `op_change` hold on to.
 */
export interface BlockInsert {
  readonly command: "I" | "A" | "c";
  /** The block's upper-left and lower-right corners. */
  readonly start: Position;
  readonly end: Position;
  readonly startVcol: number;
  readonly endVcol: number;
  /** Where the block's text started on the first line, and its length. */
  readonly textcol: number;
  readonly textlen: number;
  /** `$` was used: text is appended to the end of every line. */
  readonly toLineEnd: boolean;
  /**
   * Neovim's `pre_textlen`: how much of the first line was there before the
   * insert. Counted from where the insert started for `I` and `A`, and for
   * the whole line for `c`.
   */
  readonly preTextlen: number;
  /** The first line's indent before the insert: characters and columns. */
  readonly indentLength: number;
  readonly indentWidth: number;
  /** The cursor when the insert started. */
  readonly cursor: Position;
}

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
  /**
   * The keys of the command that started the insert, so leaving it can
   * record the whole change for `.`.
   */
  readonly redoPrefix: readonly Key[];
  readonly block: BlockInsert | null;
}

/** A named register, `"a` to `"z` (`"A` to `"Z` append to them). */
export type NamedRegister =
  | "a"
  | "b"
  | "c"
  | "d"
  | "e"
  | "f"
  | "g"
  | "h"
  | "i"
  | "j"
  | "k"
  | "l"
  | "m"
  | "n"
  | "o"
  | "p"
  | "q"
  | "r"
  | "s"
  | "t"
  | "u"
  | "v"
  | "w"
  | "x"
  | "y"
  | "z";

/** The registers that hold text: numbered, small delete and named. */
export type RegisterName =
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "-"
  | NamedRegister;

/**
 * Text in a register: characters, whole lines, or a block `width` columns
 * wide.
 */
export type Register =
  | { readonly type: "char" | "line"; readonly lines: readonly string[] }
  | {
      readonly type: "block";
      readonly lines: readonly string[];
      readonly width: number;
    };

export interface Registers {
  readonly values: Readonly<Partial<Record<RegisterName, Register>>>;
  /**
   * The register `p` puts and `""` names: the one written last (Neovim's
   * `y_previous`), or null before any yank or delete.
   */
  readonly previous: RegisterName | null;
}

/**
 * Whose defaults the engine follows: Neovim's, or Vim's with `defaults.vim`
 * (what `vim` shows without a vimrc of its own). Besides the options below,
 * the flavor decides the default mappings and plugins: Neovim maps `Y` to
 * `y$`, `Q` replays the last recording, `gc` comments and matchit drives
 * `%`, while in Vim `Y` is `yy` and `%` is the built-in one.
 */
export type Flavor = "neovim" | "vim";

/** Options, named and behaving as in Neovim. */
export interface EditorOptions {
  readonly flavor: Flavor;
  /** Width of a tab character. */
  readonly tabstop: number;
  /** Width of one indent level, used by `<Tab>` and `<BS>` in the indent. */
  readonly shiftwidth: number;
  /** Indent with spaces only, so `<Tab>` inserts spaces. */
  readonly expandtab: boolean;
  /** A new line takes the indent of the line it was opened from. */
  readonly autoindent: boolean;
  /** `<Tab>` and `<BS>` in the indent work in 'shiftwidth' steps. */
  readonly smarttab: boolean;
  /**
   * Line jumps (`gg`, `G`, `<C-d>`, ...) and linewise deletes and shifts go
   * to the first non-blank, rather than keeping the column.
   */
  readonly startofline: boolean;
  /** `J` puts two spaces after a `.`, `!` or `?`. */
  readonly joinspaces: boolean;
  /** Flags of 'formatoptions'. Only `j` (remove comment leaders on join) is used. */
  readonly formatoptions: string;
  /** Lines kept visible above and below the cursor. */
  readonly scrolloff: number;
  /** Rows of the window the text is shown in. */
  readonly height: number;
  /** The comment format `gc` uses, with `%s` for the text; "" for none. */
  readonly commentstring: string;
}

/**
 * The screen column of a cursor on a tab. Neovim computes it once (as
 * `w_virtcol`) and keeps it until the cursor moves or the line changes. Visual
 * mode may show the cursor at the other end of the tab, but starting or ending
 * it on the spot does not change the column.
 */
export interface TabCursor extends Position {
  readonly text: string;
  readonly vcol: number;
}

export interface EditorState {
  readonly options: EditorOptions;
  readonly lines: readonly string[];
  readonly cursor: Position;
  readonly mode: Mode;
  readonly visual: VisualState;
  /** Desired virtual column for `j` and `k`. `MAXCOL` sticks to line ends. */
  readonly curswant: number;
  readonly tab: TabCursor | null;
  /** Recompute `curswant` from the cursor before the next normal command. */
  readonly setCurswant: boolean;
  /** Keys of a normal-mode command typed so far, such as `2g` or `f`. */
  readonly pending: readonly Key[];
  readonly lastFind: LastFind | null;
  readonly insert: InsertSession | null;
  readonly undo: UndoHistory;
  readonly registers: Registers;
  /** Keys of the last change, which `.` repeats (Neovim's redo buffer). */
  readonly redo: readonly Key[] | null;
  /**
   * Every line was deleted, leaving one dummy empty line (Neovim's
   * `ML_EMPTY`). Deleting from such a buffer does nothing.
   */
  readonly emptyBuffer: boolean;
  /**
   * Neovim's replace stack, for `<BS>` in Replace mode: a `null` (Neovim's
   * NUL) for every typed character, followed by the character it replaced,
   * if any. Leaving insert mode empties it, but `r` fills it too and leaves
   * it, so a later Replace mode can find old entries.
   */
  readonly replaceStack: readonly (string | null)[];
}
