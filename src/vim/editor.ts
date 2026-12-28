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
  Jumps,
  Marks,
  Mode,
  Position,
  Registers,
  UndoEntry,
  TabCursor,
  UndoHeader,
  Cmdline,
  MacroState,
  Recording,
  SearchState,
  SubstituteState,
  SurroundState,
  View,
  VisualMode,
  VisualState,
} from "./state";
import { updateTopline, validateCursor } from "./screen";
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
  columns: 73,
  commentstring: "",
  hlsearch: true,
  ignorecase: false,
  smartcase: false,
  surround: false,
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
  hlsearch: false,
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
type MutableView = { -readonly [K in keyof View]: View[K] };

/**
 * The jumps of a buffer just opened: no previous context mark, and the
 * start of the buffer on the jumplist, as in a Neovim just started.
 */
const NO_JUMPS: Jumps = {
  pcmark: null,
  prevPcmark: null,
  list: [{ line: 0, col: 0 }],
  index: 1,
};

/** Neovim's `JUMPLISTSIZE`. */
const JUMPLIST_SIZE = 100;

/**
 * Neovim's `cleanup_jumplist`: of entries on the same line only the newest
 * stays, and below the last jump an entry on the cursor line goes.
 */
export function cleanJumplist(jumps: Jumps, cursorLine: number): Jumps {
  const { list, index } = jumps;
  const kept: Position[] = [];
  let at = index;
  for (let from = 0; from < list.length; from++) {
    if (index === from) at = kept.length;
    const entry = list[from];
    if (!entry) continue;
    if (!list.slice(from + 1).some((later) => later.line === entry.line))
      kept.push(entry);
  }
  if (index === list.length) at = kept.length;
  const last = kept[kept.length - 1];
  if (last && at === kept.length && last.line === cursorLine) {
    kept.pop();
    at--;
  }
  return { ...jumps, list: kept, index: at };
}

function samePosition(a: Position | null, b: Position | null): boolean {
  return a !== null && b !== null && a.line === b.line && a.col === b.col;
}

/** No selection now or before. */
const NO_VISUAL: VisualState = {
  anchor: null,
  last: null,
  size: null,
  redo: null,
  startVcol: 0,
  endVcol: 0,
};

/** Nothing surrounded yet. */
export const NO_SURROUND: SurroundState = {
  callback: "none",
  normal: { count: 1, delimiters: null },
  delete: { count: 1, char: null },
  change: { count: 1, char: null, delimiters: null },
  prompt: null,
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
  marks: Marks;
  jumps: Jumps;
  view: MutableView;
  search: SearchState;
  substitute: SubstituteState;
  cmdline: Cmdline | null;
  recording: Recording | null;
  macro: MacroState;
  surround: SurroundState;
  message: string | null;
  /** A register was run with `@` for the key being handled. */
  executing = false;
  /** Keys replayed so far for the key being handled (see `runStuffed`). */
  stuffedKeys = 0;
  /** How many `:normal` commands are running, one inside the other. */
  normalDepth = 0;
  /** How many error messages were given (Neovim's `did_emsg`). */
  errors = 0;
  /**
   * Neovim's `global_busy`: 0, or 1 while `:g` runs its command, and more
   * once an error stops it.
   */
  globalBusy = 0;
  /** The lines `:g` still has to visit, one flag for each line. */
  globalLines: boolean[] | null = null;
  /**
   * How much `:s` replaced: matches and lines (Neovim's `sub_nsubs` and
   * `sub_nlines`). `:g` adds up those of the commands it runs.
   */
  substituted = { matches: 0, lines: 0 };
  /** Neovim's `no_smartcase`, set while `*` and `#` search. */
  searchNoSmartcase = false;
  /**
   * The key comes from the user (Neovim's `KeyTyped`), not from `.` or a
   * macro. Only typed keys sync undo.
   */
  typed = true;
  /**
   * The key comes from the stuff buffer (Neovim's `KeyStuffed`), as those
   * `.` replays do: it is not mapped and does not change the last `f`
   * search. The keys of a macro are not stuffed.
   */
  stuffed = false;
  /**
   * Keys a command put in Neovim's stuff buffer, such as the text of a
   * register for `<C-r>`, run as soon as the command returns.
   */
  stuffQueue: Key[] = [];
  /**
   * Keys of a register run with `@`, or those `:norm` types (Neovim's
   * typeahead buffer), run once no stuffed keys are left.
   */
  macroQueue: Key[] = [];
  /**
   * `.` is repeating a change made in Visual mode, on as much text as that
   * one changed (Neovim's `redo_VIsual_busy`).
   */
  redoingVisual = false;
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
    this.marks = state.marks;
    this.jumps = state.jumps;
    this.view = { ...state.view };
    this.search = state.search;
    this.substitute = state.substitute;
    this.cmdline = state.cmdline;
    this.recording = state.recording;
    this.macro = state.macro;
    this.surround = state.surround;
    this.message = state.message;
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
      marks: this.marks,
      jumps: this.jumps,
      view: { ...this.view },
      search: this.search,
      substitute: this.substitute,
      cmdline: this.cmdline,
      recording: this.recording,
      macro: this.macro,
      surround: this.surround,
      message: this.message,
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

  /**
   * Replaces a line (Neovim's `ml_replace`). `col` is where the change
   * starts, as `changed_lines` gets it.
   */
  setText(text: string, line = this.cursor.line, col = 0): void {
    this.lines[line] = text;
    this.emptyBuffer = false;
    this.changedLine(line, col);
  }

  /**
   * A change at line `line` from column `col` makes the topline need
   * checking again when it is above the cursor line, or on it and not after
   * the cursor (Neovim's `changed_line_abv_curs` and
   * `changed_cline_bef_curs`).
   */
  changedLine(line: number, col = 0): void {
    const cursor = this.cursor;
    if (line < cursor.line || (line === cursor.line && cursor.col >= col))
      this.view.valid = false;
    this.view.changed = true;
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
   * Neovim's `mark_adjust`: lines `line` up to `line + count - 1` were
   * deleted, then `added` lines put in their place. A named or previous
   * context mark in a deleted line is deleted; the last Visual area and the
   * jumplist move to where the first deleted line was.
   */
  adjustMarks(line: number, count: number, added: number): void {
    const keep = (pos: Position): Position => {
      if (pos.line < line) return pos;
      if (pos.line < line + count) return { line, col: pos.col };
      return { line: pos.line + added - count, col: pos.col };
    };
    const drop = (pos: Position | null): Position | null =>
      pos === null || (pos.line >= line && pos.line < line + count)
        ? null
        : keep(pos);
    const last = this.visual.last;
    if (last) {
      this.visual.last = {
        ...last,
        start: keep(last.start),
        end: keep(last.end),
      };
    }
    // File marks are never deleted (Neovim's `ONE_ADJUST_NODEL`).
    const marks: Record<string, Position> = {};
    for (const [name, pos] of Object.entries(this.marks)) {
      if (!pos) continue;
      const moved = /^[a-z]$/.test(name) ? drop(pos) : keep(pos);
      if (moved) marks[name] = moved;
    }
    this.marks = marks;
    const { jumps } = this;
    this.jumps = {
      pcmark: drop(jumps.pcmark),
      prevPcmark: drop(jumps.prevPcmark),
      list: jumps.list.map(keep),
      index: jumps.index,
    };
  }

  /**
   * Neovim's `mark_col_adjust`: text of line `line` from column `col` moved
   * `lines` lines down and `cols` columns right, with `removed` blanks taken
   * out before it. Columns are in UTF-8 bytes.
   */
  moveMarks(
    line: number,
    col: number,
    lines: number,
    cols: number,
    removed = 0,
  ): void {
    if (lines === 0 && cols === 0) return;
    const move = (pos: Position): Position => {
      if (pos.line !== line || pos.col < col) return pos;
      let to = pos.col + cols;
      if (cols < 0 && pos.col <= -cols) to = 0;
      else if (pos.col < removed) to = cols + removed;
      return { line: pos.line + lines, col: to };
    };
    const maybe = (pos: Position | null): Position | null =>
      pos === null ? null : move(pos);
    const last = this.visual.last;
    if (last) {
      this.visual.last = {
        ...last,
        start: move(last.start),
        end: move(last.end),
      };
    }
    const marks: Record<string, Position> = {};
    for (const [name, pos] of Object.entries(this.marks))
      if (pos) marks[name] = move(pos);
    this.marks = marks;
    const { jumps } = this;
    this.jumps = {
      pcmark: maybe(jumps.pcmark),
      prevPcmark: maybe(jumps.prevPcmark),
      list: jumps.list.map(move),
      index: jumps.index,
    };
  }

  /**
   * Neovim's `setpcmark`: the cursor (or `at`) becomes the previous context
   * mark and goes on the jumplist.
   */
  setPcmark(at: Position = this.cursor): void {
    // `:g` sets it once, before the first command it runs.
    if (this.globalBusy > 0) return;
    const pcmark = this.inBytes(at);
    let list = [...this.jumps.list, pcmark];
    if (list.length > JUMPLIST_SIZE) list = list.slice(1);
    this.jumps = {
      pcmark,
      prevPcmark: this.jumps.pcmark,
      list,
      index: list.length,
    };
  }

  /**
   * `m'`: Neovim's `setmark_pos` for the previous context mark, which keeps
   * the new mark even when the cursor does not move.
   */
  markContext(): void {
    this.setPcmark();
    this.jumps = { ...this.jumps, prevPcmark: this.jumps.pcmark };
  }

  /**
   * Neovim's `checkpcmark`, after every command: a jump that did not move
   * the cursor gives the previous context mark back.
   */
  checkPcmark(): void {
    const { pcmark, prevPcmark } = this.jumps;
    if (prevPcmark === null) return;
    const stayed =
      pcmark === null || samePosition(pcmark, this.inBytes(this.cursor));
    this.jumps = {
      ...this.jumps,
      pcmark: stayed ? prevPcmark : pcmark,
      prevPcmark: null,
    };
  }

  /** Neovim's `cleanup_jumplist`, before moving through the list. */
  cleanupJumplist(): void {
    this.jumps = cleanJumplist(this.jumps, this.cursor.line);
  }

  /**
   * Neovim's `get_jumplist`: the entry `count` steps from the current one,
   * or null past either end. The first `<C-o>` after a jump puts the cursor
   * on the list first.
   */
  jumplistEntry(count: number): Position | null {
    this.cleanupJumplist();
    if (this.jumps.list.length === 0) return null;
    const { list, index } = this.jumps;
    if (index + count < 0 || index + count >= list.length) return null;
    let at = index;
    if (at === list.length) {
      this.setPcmark();
      at = this.jumps.index - 1;
      if (at + count < 0) {
        this.jumps = { ...this.jumps, index: at };
        return null;
      }
    }
    at += count;
    this.jumps = { ...this.jumps, index: at };
    return this.jumps.list[at] ?? null;
  }

  /**
   * Puts `texts` in the place of `count` lines from line `at`, and nothing
   * else. Returns the lines taken out. `:g` does not visit lines put in.
   */
  spliceLines(at: number, count: number, texts: readonly string[]): string[] {
    this.globalLines?.splice(at, count, ...texts.map(() => false));
    return this.lines.splice(at, count, ...texts);
  }

  /** Moves every mark to the line `to` gives for its line. */
  mapMarks(to: (line: number) => number): void {
    const move = ({ line, col }: Position): Position => ({
      line: to(line),
      col,
    });
    const maybe = (pos: Position | null) => (pos === null ? null : move(pos));
    const last = this.visual.last;
    if (last)
      this.visual.last = {
        ...last,
        start: move(last.start),
        end: move(last.end),
      };
    const marks: Record<string, Position> = {};
    for (const [name, pos] of Object.entries(this.marks))
      if (pos) marks[name] = move(pos);
    this.marks = marks;
    const { jumps } = this;
    this.jumps = {
      pcmark: maybe(jumps.pcmark),
      prevPcmark: maybe(jumps.prevPcmark),
      list: jumps.list.map(move),
      index: jumps.index,
    };
  }

  /** Inserts lines before line `at` (Neovim's `ml_append` after `at - 1`). */
  insertLines(
    at: number,
    texts: readonly string[],
    marksFrom: number = at,
  ): void {
    if (texts.length === 0) return;
    this.spliceLines(at, 0, texts);
    this.emptyBuffer = false;
    this.adjustMarks(marksFrom, 0, texts.length);
    this.changedLine(at);
  }

  /**
   * Deletes `count` lines from line `at` (Neovim's `ml_delete`). Deleting
   * the last line leaves one empty line and marks the buffer empty.
   */
  deleteLines(at: number, count: number): void {
    if (count <= 0) return;
    this.spliceLines(at, count, []);
    if (this.lines.length === 0) {
      this.spliceLines(0, 0, [""]);
      this.emptyBuffer = true;
    }
    this.adjustMarks(at, count, 0);
    this.changedLine(at);
  }

  /** A failed command: keys still waiting to be replayed are dropped. */
  beepFlush(): void {
    this.flushed = true;
  }

  /**
   * Shows an error message, which like any error flushes the keys still to
   * be replayed (Neovim's `emsg`).
   */
  emsg(message: string): void {
    this.message = message;
    this.errors++;
    if (this.globalBusy > 0) this.globalBusy++;
    this.beepFlush();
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
        marks: this.marks,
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
          marks: this.open?.marks ?? this.marks,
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

/**
 * A fresh state in normal mode, with the initial text not undoable. The
 * window starts at `topline`, or as near it as shows the cursor.
 */
export function createState(
  lines: readonly string[],
  cursor: Position,
  changed: Partial<EditorOptions> = {},
  topline = 0,
): EditorState {
  if (lines.length === 0) throw new Error("A buffer has at least one line");
  const options = flavorOptions(changed);
  for (const name of ["tabstop", "shiftwidth", "height", "columns"] as const) {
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
    marks: {},
    jumps: NO_JUMPS,
    view: {
      topline: Math.max(0, Math.min(topline, lines.length - 1)),
      valid: false,
      validLine: cursor.line,
      scroll: Math.max(Math.floor(options.height / 2), 1),
      changed: false,
      wcol: 0,
      wrow: 0,
    },
    search: {
      search: null,
      substitute: null,
      last: "search",
      offset: { dir: "/", line: false, end: false, off: 0 },
      noHlsearch: false,
    },
    substitute: {
      replacement: null,
      tilde: "",
      flags: { all: false, error: true, count: false, ignoreCase: null },
    },
    cmdline: null,
    recording: null,
    macro: { lastExecuted: null, lastRecorded: null },
    surround: NO_SURROUND,
    message: null,
  });
  const line = lines[cursor.line];
  if (line === undefined) {
    throw new Error(`Cursor line ${cursor.line} is outside the buffer`);
  }
  editor.checkCursor();
  // Neovim's `nvim_win_set_cursor` shows the cursor line.
  updateTopline(editor);
  validateCursor(editor);
  return editor.toState();
}

export { MAXCOL };
