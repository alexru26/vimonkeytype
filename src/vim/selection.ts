/**
 * What a Visual mode selection covers on each line: for drawing it, and for
 * telling whether two selections are the same text.
 */
import { isVisualMode } from "./editor";
import { isBefore, samePos } from "./motions";
import type { EditorState, Position, VisualMode } from "./state";
import { MAXCOL, nextCol, vcolSpan } from "./text";

/** A selection, with the cursor at either end of it. */
export interface Selection {
  readonly mode: VisualMode;
  readonly anchor: Position;
  readonly cursor: Position;
  /** A block that reaches the end of every line, as after `$`. */
  readonly toLineEnd: boolean;
}

/** The selected part of one line: string indices `[from, to)`. */
export interface SelectedRow {
  readonly from: number;
  readonly to: number;
  /** The line break is selected too, shown as a cell past the text. */
  readonly lineBreak: boolean;
}

/**
 * Whether a selection in `mode` is a block that reaches the end of every
 * line, as after `$`. A desired column still to be recomputed no longer
 * counts.
 */
export function reachesLineEnds(
  mode: VisualMode,
  { curswant, setCurswant }: Pick<EditorState, "curswant" | "setCurswant">,
): boolean {
  return mode === "visual-block" && !setCurswant && curswant === MAXCOL;
}

/** The selection in `state`, or null outside Visual mode. */
export function selectionOf(state: EditorState): Selection | null {
  const { mode, visual, cursor } = state;
  if (!isVisualMode(mode) || !visual.anchor) return null;
  return {
    mode,
    anchor: visual.anchor,
    cursor,
    toLineEnd: reachesLineEnds(mode, state),
  };
}

/** `state` in Visual mode with `selection`, as if it had just been made. */
export function withSelection(
  state: EditorState,
  selection: Selection,
): EditorState {
  return {
    ...state,
    mode: selection.mode,
    cursor: { ...selection.cursor },
    visual: { ...state.visual, anchor: { ...selection.anchor } },
    ...(selection.toLineEnd
      ? { curswant: MAXCOL, setCurswant: false }
      : { setCurswant: true }),
  };
}

/** The first and last selected line. */
export function selectedLines(selection: Selection): {
  top: number;
  bottom: number;
} {
  const { anchor, cursor } = selection;
  return {
    top: Math.min(anchor.line, cursor.line),
    bottom: Math.max(anchor.line, cursor.line),
  };
}

/** The screen columns of a block, from its left to its right edge. */
export function blockColumns(
  lines: readonly string[],
  selection: Selection,
  tabstop: number,
): { left: number; right: number } {
  const span = ({ line, col }: Position) =>
    vcolSpan(lines[line] ?? "", col, tabstop);
  const a = span(selection.anchor);
  const b = span(selection.cursor);
  return {
    left: Math.min(a.start, b.start),
    right: selection.toLineEnd ? MAXCOL : Math.max(a.end, b.end),
  };
}

/**
 * The selected part of every line the selection touches. A line too short to
 * reach a block has an empty row.
 */
export function selectionRows(
  lines: readonly string[],
  selection: Selection,
  tabstop: number,
): Map<number, SelectedRow> {
  const rows = new Map<number, SelectedRow>();
  const { top, bottom } = selectedLines(selection);
  if (selection.mode === "visual-block") {
    const { left, right } = blockColumns(lines, selection, tabstop);
    for (let line = top; line <= bottom; line++) {
      const text = lines[line] ?? "";
      let from = text.length;
      let to = text.length;
      for (let col = 0; col < text.length; col = nextCol(text, col)) {
        const cell = vcolSpan(text, col, tabstop);
        if (cell.end < left) continue;
        if (cell.start > right) {
          to = col;
          break;
        }
        if (from === text.length) from = col;
      }
      rows.set(line, { from: Math.min(from, to), to, lineBreak: false });
    }
    return rows;
  }
  const { anchor, cursor, mode } = selection;
  const [start, end] = isBefore(cursor, anchor)
    ? [cursor, anchor]
    : [anchor, cursor];
  for (let line = top; line <= bottom; line++) {
    const { length } = lines[line] ?? "";
    if (mode === "visual-line") {
      rows.set(line, { from: 0, to: length, lineBreak: true });
      continue;
    }
    const last = line === end.line;
    const ends = last && end.col < length;
    rows.set(line, {
      from: line === start.line ? start.col : 0,
      to: ends ? nextCol(lines[line] ?? "", end.col) : length,
      lineBreak: !ends,
    });
  }
  return rows;
}

/** Whether two selections have the same kind and cover the same text. */
export function sameSelection(
  lines: readonly string[],
  a: Selection,
  b: Selection,
  tabstop: number,
): boolean {
  if (a.mode !== b.mode) return false;
  const x = selectedLines(a);
  const y = selectedLines(b);
  if (x.top !== y.top || x.bottom !== y.bottom) return false;
  if (a.mode === "visual-line") return true;
  if (a.mode === "visual") {
    return (
      (samePos(a.anchor, b.anchor) && samePos(a.cursor, b.cursor)) ||
      (samePos(a.anchor, b.cursor) && samePos(a.cursor, b.anchor))
    );
  }
  const rows = selectionRows(lines, b, tabstop);
  for (const [line, row] of selectionRows(lines, a, tabstop)) {
    const other = rows.get(line);
    if (row.from !== other?.from || row.to !== other.to) return false;
  }
  return true;
}
