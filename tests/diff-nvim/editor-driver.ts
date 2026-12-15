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

/** Indent options set before the keys run. */
export interface IndentOptions {
  tabstop: number;
  shiftwidth: number;
  expandtab: boolean;
}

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
  /** Indent options. Neovim's defaults when left out. */
  options?: IndentOptions;
}

export interface EditorSnapshot {
  lines: string[];
  cursor: Position;
  mode: Mode;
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
