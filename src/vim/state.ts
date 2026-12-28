import type { Key } from "./keys";
import type { LastFind } from "./motions";

/** Visual mode by character, by line or by block (`v`, `V`, `<C-v>`). */
export type VisualMode = "visual" | "visual-line" | "visual-block";

export type Mode = "normal" | "insert" | "replace" | VisualMode | "cmdline";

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
  /** Marks `a` to `z` before the change (Neovim's `uh_namedm`). */
  readonly marks: Marks;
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
  /**
   * After `<C-r>`, waiting for a register name: "" for `<C-r>{reg}`, or the
   * second key of `<C-r><C-r>`, `<C-r><C-o>` and `<C-r><C-p>`. Null when
   * not waiting.
   */
  readonly ctrlR: "" | "<C-r>" | "<C-o>" | "<C-p>" | null;
  /**
   * The topline after the last key (-1 before the first) and whether the
   * key was a backspace, for Neovim's scroll after a line break on the
   * last row (see `insertCheck`).
   */
  readonly oldTopline: number;
  readonly didBackspace: boolean;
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
 * `y$` and `&` to `:&&`, `Q` replays the last recording, `gc` comments,
 * matchit drives `%` and a `:s` is previewed as it is typed, while in Vim `Y`
 * is `yy`, `&` is `:s` and `%` is the built-in one.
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
  /** Cells of text in one row of the window; longer lines wrap. */
  readonly columns: number;
  /** The comment format `gc` uses, with `%s` for the text; "" for none. */
  readonly commentstring: string;
  /** Highlight every match of the last pattern used. */
  readonly hlsearch: boolean;
  /** Patterns match either case. */
  readonly ignorecase: boolean;
  /** With 'ignorecase', a pattern with an uppercase letter matches case. */
  readonly smartcase: boolean;
  /**
   * The nvim-surround plugin is installed, with its default mappings: `ys`,
   * `ds`, `cs`, and `S` in Visual mode.
   */
  readonly surround: boolean;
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

/**
 * Marks set with `m`: `a` to `z` belong to the buffer (Neovim's
 * `b_namedm`), `A` to `Z` and `0` to `9` are file marks (`namedfm`), here
 * always in the one buffer. Columns are UTF-8 bytes, as Neovim keeps them
 * when the text changes.
 */
export type Marks = Readonly<Partial<Record<string, Position>>>;

/**
 * Where jumps went from: the previous context mark (`''`) and the jumplist
 * (`<C-o>`, `<C-i>`). Columns are UTF-8 bytes.
 */
export interface Jumps {
  /** Neovim's `w_pcmark`, or null before the first jump. */
  readonly pcmark: Position | null;
  /** Neovim's `w_prev_pcmark`, kept until the command that set it ends. */
  readonly prevPcmark: Position | null;
  /** Oldest first, at most 100 entries (Neovim's `w_jumplist`). */
  readonly list: readonly Position[];
  /** Where `<C-o>` and `<C-i>` are in the list; its length after a jump. */
  readonly index: number;
}

/** What follows a search pattern, as `/foo/e+1` (Neovim's `SearchOffset`). */
export interface SearchOffset {
  /** The direction of the last search: `/` forward, `?` backward. */
  readonly dir: "/" | "?";
  /** The offset is in lines (`/foo/+1`). */
  readonly line: boolean;
  /** The offset counts from the end of the match (`/foo/e`). */
  readonly end: boolean;
  readonly off: number;
}

/** A pattern kept to be used again (Neovim's `SearchPattern`). */
export interface SavedPattern {
  readonly text: string;
  /** The pattern came from `*` or `#`, which never use 'smartcase'. */
  readonly noSmartcase: boolean;
}

/** The last patterns (Neovim's `spats`, `last_idx` and `no_hlsearch`). */
export interface SearchState {
  /** The last pattern of a search or `:g`; null before any. */
  readonly search: SavedPattern | null;
  /** The last pattern of `:s` or `:g`; null before any. */
  readonly substitute: SavedPattern | null;
  /**
   * Which of the two was used last: the one `n` goes on with, 'hlsearch'
   * highlights and the `"/` register holds.
   */
  readonly last: "search" | "substitute";
  readonly offset: SearchOffset;
  /** Search highlighting is off until the next search (`<C-l>`). */
  readonly noHlsearch: boolean;
}

/** The flags of `:s`, which `&&` uses again. */
export interface SubstituteFlags {
  /** `g`: replace every match on a line. */
  readonly all: boolean;
  /** No `e`: finding nothing is an error. */
  readonly error: boolean;
  /** `n`: only count the matches. */
  readonly count: boolean;
  /** `i` or `I`: the case to match whatever the options say. */
  readonly ignoreCase: boolean | null;
}

/** What `:s` keeps for the next one. */
export interface SubstituteState {
  /** The last replacement as typed (Neovim's `old_sub`), or null. */
  readonly replacement: string | null;
  /** What `~` in a replacement stands for (Neovim's `reg_prev_sub`). */
  readonly tilde: string;
  readonly flags: SubstituteFlags;
}

/**
 * The command line, open while a search pattern is typed after `/` or `?`,
 * an ex command after `:`, or the tag or function name a surround asks for.
 * A command that `/`, `?` or `:` opened it for waits in `command` and runs
 * with the text when the line is entered; a surround waits in
 * `SurroundState.prompt`.
 */
export interface Cmdline {
  /** `@` is a question a command asks, shown as `prompt`. */
  readonly type: "/" | "?" | ":" | "@";
  /** What is shown before the text, for `@`. */
  readonly prompt?: string;
  /** The text typed so far; the cursor is always at its end. */
  readonly text: string;
  /**
   * A key that waits for the next one: `<C-r>` and `<C-r><C-r>` for a
   * register name, `<C-v>` for a character to insert as it is.
   */
  readonly waiting: "<C-r>" | "<C-r><C-r>" | "<C-v>" | null;
  /** The mode to go back to: normal or Visual. */
  readonly mode: Mode;
  /** The count the search will use, for 'incsearch'. */
  readonly count: number;
  /**
   * How many keys were typed for the command so far, for a recording to
   * leave them out when the command is blocked.
   */
  readonly typed: number;
  /** `:` was typed on a selection, which it ended. */
  readonly visual?: true;
  /** The waiting command, as the engine parsed it (opaque here). */
  readonly command: unknown;
}

/** The text a surround puts on each side, as lines. */
export interface Delimiters {
  readonly left: readonly string[];
  readonly right: readonly string[];
}

/** What a surround command waits for before it goes on. */
export interface SurroundPrompt {
  /** The key typed next says which delimiters to add, delete or change. */
  readonly kind: "add" | "add-visual" | "delete" | "change" | "replace";
  /** The tag or function name asked for on the command line, once it is. */
  readonly input?: "tag" | "element" | "function" | "function-name";
  /** For "replace", the key that found the delimiters to change. */
  readonly char?: string;
  /**
   * For "add", the first and last character to surround; for "add-visual",
   * those of the selection.
   */
  readonly first?: Position;
  readonly last?: Position;
  /** For "add-visual", the kind of selection, and whether `$` ended it. */
  readonly mode?: VisualMode;
  readonly toLineEnd?: boolean;
  readonly count?: number;
}

/**
 * What nvim-surround keeps to repeat its last command with `.`: the function
 * the repeated operator runs, and what was typed for each (its `cache`).
 */
export interface SurroundState {
  /** 'operatorfunc': the kind of command, or "none" for one that is over. */
  readonly callback: "normal" | "delete" | "change" | "none";
  readonly normal: {
    readonly count: number;
    readonly delimiters: Delimiters | null;
  };
  readonly delete: { readonly count: number; readonly char: string | null };
  readonly change: {
    readonly count: number;
    readonly char: string | null;
    readonly delimiters: Delimiters | null;
  };
  readonly prompt: SurroundPrompt | null;
}

/** A recording started with `q{reg}`. */
export interface Recording {
  /** The register named after `q`. */
  readonly register: string;
  /** The keys typed since, up to and including the `q` that stops. */
  readonly keys: readonly string[];
}

/** The registers `@@` and `Q` run. */
export interface MacroState {
  /** The register run last with `@` (Neovim's `execreg_lastc`). */
  readonly lastExecuted: string | null;
  /** The register recorded last (Neovim's `reg_recorded`). */
  readonly lastRecorded: string | null;
}

/** The window onto the buffer (Neovim's `w_topline` and its validity). */
export interface View {
  /** The first line in the window, zero-based. */
  readonly topline: number;
  /**
   * Neovim's `VALID_TOPLINE`: the topline was checked against the cursor,
   * and stays until the cursor goes to another line or the text above it
   * changes. Scrolling sets it, so the window does not jump back.
   */
  readonly valid: boolean;
  /** The cursor line `valid` was checked with (Neovim's `w_valid_cursor`). */
  readonly validLine: number;
  /** The 'scroll' option: how many lines `<C-d>` and `<C-u>` scroll. */
  readonly scroll: number;
  /**
   * Neovim's `b_mod_set`: the text changed since the screen was last drawn.
   * The reference Neovim has no screen to draw, so it stays set once the
   * text changes.
   */
  readonly changed: boolean;
  /**
   * The cursor's screen column and row when they were last computed
   * (Neovim's `w_wcol` and `w_wrow`, set by `validate_cursor`).
   */
  readonly wcol: number;
  readonly wrow: number;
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
  readonly marks: Marks;
  readonly jumps: Jumps;
  readonly view: View;
  readonly search: SearchState;
  readonly substitute: SubstituteState;
  /** The open command line, in `cmdline` mode. */
  readonly cmdline: Cmdline | null;
  /** The keys being recorded with `q{reg}`, or null. */
  readonly recording: Recording | null;
  readonly macro: MacroState;
  readonly surround: SurroundState;
  /**
   * The message the last key showed below the text, such as an error. The
   * next key clears it.
   */
  readonly message: string | null;
}
