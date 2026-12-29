import type { EditorOptions } from "@/vim";

/**
 * Shared contract for the differential tests. The vim engine (M1+) and a real
 * headless Neovim both implement `EditorDriver`, the same cases run through
 * both, and their snapshots must be equal.
 */

export type Mode =
  | "normal"
  | "insert"
  | "replace"
  | "visual"
  | "visual-line"
  | "visual-block"
  | "operator-pending"
  | "cmdline";

/** A zero-based position. `col` is a JavaScript string index into the line. */
export interface Position {
  line: number;
  col: number;
}

/** Options set before the keys run; the flavor's defaults fill in the rest. */
export type CaseOptions = Partial<EditorOptions>;

export interface EditorCase {
  /** Initial buffer contents, one entry per line. Must not be empty. */
  lines: string[];
  /** Initial cursor position. */
  cursor: Position;
  /**
   * Keys to type, in vim key notation (e.g. `dw`, `ihello<Esc>`, `<C-v>j`).
   * A literal `<` is written `<lt>`.
   */
  keys: string;
  /** Options. Neovim's defaults when left out. */
  options?: CaseOptions;
  /** Mappings the keys go through, as vimrc lines. */
  vimrc?: string;
}

/** A register's contents, as Vim's `getreg(name, 1, 1)` and `getregtype()`. */
export interface RegisterSnapshot {
  /**
   * `v` for characterwise, `V` for linewise, `<C-v>` and the width for
   * blockwise, "" for empty.
   */
  type: string;
  lines: string[];
}

/** The registers the engine fills: unnamed (`"`), numbered, `-` and named. */
export const REGISTER_NAMES = [
  '"',
  ..."0123456789",
  "-",
  ..."abcdefghijklmnopqrstuvwxyz",
] as const;

/** A mark position: zero-based line and UTF-8 byte column. */
export interface MarkSnapshot {
  line: number;
  byte: number;
}

/** The marks `m` sets: buffer marks `a` to `z`, file marks and digits. */
export const MARK_NAMES = [
  ..."abcdefghijklmnopqrstuvwxyz",
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  ..."0123456789",
] as const;

export interface EditorSnapshot {
  lines: string[];
  cursor: Position;
  /** Where the selection starts, in Visual mode. The cursor is its end. */
  visualStart: Position | null;
  mode: Mode;
  registers: Record<string, RegisterSnapshot>;
  /** Every mark in `MARK_NAMES`, null when not set. */
  marks: Record<string, MarkSnapshot | null>;
  /** The previous context mark (`''`), null when not set. */
  pcmark: MarkSnapshot | null;
  /** The jumplist as `getjumplist()` gives it, after its clean-up. */
  jumplist: { list: MarkSnapshot[]; index: number };
  /** The first line in the window, zero-based. */
  topline: number;
  /** The 'scroll' option. */
  scroll: number;
  /**
   * The last search: the `"/` register, `v:hlsearch` and
   * `v:searchforward`.
   */
  search: { pattern: string; hlsearch: boolean; forward: boolean };
  /** The open command line, `getcmdtype()` and `getcmdline()`. */
  cmdline: { type: string; text: string } | null;
  /** `reg_recording()` and `reg_recorded()`, "" for none. */
  macro: { recording: string; recorded: string };
}

export interface EditorDriver {
  /**
   * Runs one case in isolation. No editor state (registers, recordings,
   * search, repeat, options) carries over from earlier cases, and the initial
   * lines are not undoable.
   */
  run(testCase: EditorCase): Promise<EditorSnapshot>;
  close(): Promise<void>;
}
