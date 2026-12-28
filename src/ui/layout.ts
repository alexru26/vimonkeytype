import { byteLength, charWidth, cursorVcol, nextCol } from "@/vim/text";

/** One character of a line as it appears on screen. */
export interface Cell {
  /** String index of the character in the line. */
  col: number;
  /** What to draw: the character, or blanks for a tab. */
  text: string;
  /** Width in terminal cells. */
  width: number;
  /** A tab, which is drawn as blanks. */
  tab: boolean;
}

const CONTROL = /^[\x00-\x1f\x7f]$/;

/** A control character as Neovim shows it, such as `^A`. */
function caret(ch: string): string {
  return `^${String.fromCharCode((ch.charCodeAt(0) + 0x40) % 0x80)}`;
}

/** `text` on the command line, with its control characters made visible. */
export function printable(text: string): string {
  return Array.from(text, (ch) => (CONTROL.test(ch) ? caret(ch) : ch)).join("");
}

/** Splits a line into cells the way Neovim draws it. */
export function layoutLine(line: string, tabstop: number): Cell[] {
  const cells: Cell[] = [];
  let vcol = 0;
  for (let col = 0; col < line.length;) {
    const next = nextCol(line, col);
    const ch = line.slice(col, next);
    const width = charWidth(ch, vcol, tabstop);
    const tab = ch === "\t";
    let text = ch;
    if (tab) text = " ".repeat(width);
    else if (CONTROL.test(ch)) text = caret(ch);
    cells.push({ col, text, width, tab });
    vcol += width;
    col = next;
  }
  return cells;
}

/**
 * Hybrid line numbers: the cursor line shows its absolute number, the others
 * their distance to it.
 */
export function lineNumber(line: number, cursorLine: number): number {
  return line === cursorLine ? line + 1 : Math.abs(line - cursorLine);
}

/**
 * Vim's ruler: line, byte column and, when it differs, screen column, such
 * as `3,5` or `3,2-9` on a tab. An empty line shows `0-1`.
 */
export function ruler(
  line: string,
  lineIndex: number,
  col: number,
  insert: boolean,
  tabstop: number,
): string {
  if (line.length === 0) return `${lineIndex + 1},0-1`;
  const byteCol = byteLength(line.slice(0, col)) + 1;
  const screenCol = cursorVcol(line, col, tabstop, insert) + 1;
  return byteCol === screenCol
    ? `${lineIndex + 1},${byteCol}`
    : `${lineIndex + 1},${byteCol}-${screenCol}`;
}
