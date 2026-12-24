import { Fragment, type ReactNode } from "react";
import { MAX_LINES } from "@/content/corpus";
import {
  formatKeys,
  isVisualMode,
  selectionOf,
  selectionRows,
  type EditorState,
  type Mode,
  type SelectedRow,
  type Selection,
  type VisualMode,
} from "@/vim";
import { BREAK, type LineDiff } from "./diffView";
import { layoutLine, lineNumber, ruler, type Cell } from "./layout";

const MODE_NAMES: Record<Mode, string> = {
  normal: "NORMAL",
  insert: "INSERT",
  replace: "REPLACE",
  visual: "VISUAL",
  "visual-line": "V-LINE",
  "visual-block": "V-BLOCK",
  cmdline: "COMMAND",
};

function CellView({ cell }: { cell: Cell }): ReactNode {
  if (cell.width === 1 || cell.tab) return cell.text;
  // Wide characters get exactly their cells, whatever the font draws.
  return (
    <span className="wide" style={{ width: `${cell.width}ch` }}>
      {cell.text}
    </span>
  );
}

function Cursor({
  children,
  line,
  col,
}: {
  children: ReactNode;
  line: number;
  col: number;
}) {
  return (
    <span
      className="cursor"
      data-testid="cursor"
      data-line={line}
      data-col={col}
    >
      {children}
    </span>
  );
}

/** How a cell is highlighted: the current target, or one still to come. */
export type MarkKind = "target" | "upcoming";

/** A marked cell, numbered when the targets are visited in order. */
export interface Mark {
  readonly kind: MarkKind;
  readonly label?: string;
}

/** Marked cells, keyed by `line:col`. */
export type Marks = ReadonlyMap<string, Mark>;

/** The highlights on one cell. */
interface Highlight {
  readonly mark: Mark | undefined;
  /** Part of the region a task asks to select. */
  readonly region: boolean;
  /** Part of the live selection. */
  readonly selected: boolean;
}

/** Neighbouring cells with the same highlights. */
function Highlighted({
  highlight: { mark, region, selected },
  line,
  col,
  children,
}: {
  highlight: Highlight;
  line: number;
  col: number;
  children: ReactNode;
}) {
  const classes = [
    ...(mark ? ["mark", mark.kind] : []),
    ...(mark?.label ? ["numbered"] : []),
    ...(region ? ["region"] : []),
    ...(selected ? ["selected"] : []),
  ];
  return (
    <span
      className={classes.join(" ")}
      data-testid={mark?.kind}
      data-label={mark?.label}
      data-line={line}
      data-col={col}
    >
      {children}
    </span>
  );
}

/** Text an edit task still wants added, drawn faintly where it goes. */
function Ghost({ text }: { text: string }) {
  return (
    <span className="ghost" data-testid="ghost">
      {text}
    </span>
  );
}

/** A character an edit task wants gone. */
function Deleted({ children }: { children: ReactNode }) {
  return (
    <span className="deleted" data-testid="deleted">
      {children}
    </span>
  );
}

/** Whether a highlighted row covers the cell at `col` of a line. */
function covers(
  row: SelectedRow | undefined,
  col: number,
  length: number,
): boolean {
  if (!row) return false;
  return col < length ? col >= row.from && col < row.to : row.lineBreak;
}

/**
 * One line of text, with the cursor drawn on it when it is the cursor line,
 * marked cells, the region to select, the selection, and the differences from
 * an edit task's target.
 */
function LineText({
  text,
  line,
  cursorCol,
  cursorStyle,
  tabstop,
  marks,
  region,
  selected,
  diff,
}: {
  text: string;
  line: number;
  cursorCol: number | null;
  cursorStyle: CursorStyle;
  tabstop: number;
  marks: ReadonlyMap<number, Mark> | undefined;
  region: SelectedRow | undefined;
  selected: SelectedRow | undefined;
  diff: LineDiff | undefined;
}): ReactNode {
  const cells = layoutLine(text, tabstop);
  const parts: ReactNode[] = [];
  const { bar, tabEnd } = cursorStyle;
  const highlightAt = (col: number): Highlight => ({
    mark: marks?.get(col),
    region: covers(region, col, text.length),
    selected: covers(selected, col, text.length),
  });
  // Cells that look the same are drawn together, from `start` on.
  let run: ReactNode[] = [];
  let runText = "";
  let start = 0;
  let current: Highlight = { mark: undefined, region: false, selected: false };
  const flushText = (): void => {
    if (runText) run.push(runText);
    runText = "";
  };
  const flush = (): void => {
    flushText();
    if (run.length === 0) return;
    const { mark, region: wanted, selected: taken } = current;
    const children = run;
    const key = `run-${parts.length}`;
    parts.push(
      mark || wanted || taken ? (
        <Highlighted key={key} highlight={current} line={line} col={start}>
          {children}
        </Highlighted>
      ) : (
        <Fragment key={key}>{children}</Fragment>
      ),
    );
    run = [];
  };
  /** Goes on to the cell at `col`, in a new run when it looks different. */
  const moveTo = (col: number): void => {
    const next = highlightAt(col);
    // Each marked cell is one target, so it gets its own element.
    if (
      next.mark ||
      current.mark ||
      next.region !== current.region ||
      next.selected !== current.selected
    ) {
      flush();
      start = col;
      current = next;
    }
  };
  const add = (node: ReactNode): void => {
    flushText();
    run.push(node);
  };
  const ghost = (col: number): void => {
    const inserted = diff?.inserts.get(col);
    if (inserted === undefined) return;
    // Not part of the text yet, so never part of a highlight.
    flush();
    start = col;
    parts.push(<Ghost key={`ghost-${col}`} text={inserted} />);
  };
  const cursor = (col: number, children: ReactNode): void =>
    add(
      <Cursor key="cursor" line={line} col={col}>
        {children}
      </Cursor>,
    );
  let cursorDrawn = false;
  for (const cell of cells) {
    const { col } = cell;
    moveTo(col);
    const deleted = diff?.deleted.has(col) ?? false;
    const view = deleted ? (
      <Deleted>
        <CellView cell={cell} />
      </Deleted>
    ) : (
      <CellView cell={cell} />
    );
    if (cursorCol === col) {
      cursorDrawn = true;
      if (bar) {
        // Typing goes in at the bar, so text still to come follows it.
        cursor(col, "");
        ghost(col);
        add(<span key={col}>{view}</span>);
      } else if (cell.tab) {
        // Neovim shows the cursor on the last cell of a tab, except at the
        // start of a selection.
        ghost(col);
        const rest = " ".repeat(cell.width - 1);
        if (tabEnd) add(rest);
        cursor(col, " ");
        if (!tabEnd) add(rest);
      } else {
        ghost(col);
        cursor(col, view);
      }
      continue;
    }
    ghost(col);
    if (!deleted && (cell.width === 1 || cell.tab)) runText += cell.text;
    else add(<span key={col}>{view}</span>);
  }
  // Past the text: the cursor, a selected line break, or an empty line's
  // mark, which has no cell of its own.
  moveTo(text.length);
  const onEnd = cursorCol !== null && !cursorDrawn;
  if (!(onEnd && bar)) ghost(text.length);
  if (onEnd) {
    cursor(cursorCol, bar ? "" : " ");
    if (bar) ghost(text.length);
  } else if (
    current.region ||
    current.selected ||
    (current.mark && text === "")
  ) {
    add(" ");
  }
  if (diff?.joinsNext) {
    add(
      <span key="break" className="deleted break" data-testid="deleted">
        {BREAK}
      </span>,
    );
  }
  flush();
  return parts;
}

/** How the cursor is drawn in the current mode. */
interface CursorStyle {
  /** A bar between characters, as in Insert mode. */
  readonly bar: boolean;
  /** On the last cell of a tab rather than the first. */
  readonly tabEnd: boolean;
}

/** Neovim's default 'guicursor', and where it shows the cursor on a tab. */
function cursorStyle(state: EditorState): CursorStyle {
  const { mode, visual, cursor } = state;
  if (mode === "normal") return { bar: false, tabEnd: true };
  const { anchor } = visual;
  const afterAnchor =
    anchor !== null &&
    (anchor.line < cursor.line ||
      (anchor.line === cursor.line && anchor.col < cursor.col));
  return {
    bar: mode === "insert",
    tabEnd: isVisualMode(mode) && afterAnchor,
  };
}

/** A region to select, and what selecting it is for. */
export interface RegionToSelect {
  readonly selection: Selection;
  /** `select` for the selection itself, `edit` for a change through it. */
  readonly purpose: "select" | "edit";
}

/** Names the mode to use, as the statusline will show it. */
function regionTag(mode: VisualMode, purpose: RegionToSelect["purpose"]) {
  const verb = purpose === "select" ? "select in" : "edit with";
  return `${verb} ${MODE_NAMES[mode]}`;
}

/**
 * The editor: hybrid line numbers, text, cursor and a statusline. Like a
 * Neovim window, rows past the end of the text show `~`, so the editor keeps
 * its size from text to text.
 */
export function Buffer({
  state,
  focused,
  marks,
  region,
  diffs,
  textId,
  flash = 0,
}: {
  state: EditorState;
  focused: boolean;
  marks?: Marks;
  /** The region the task asks to select. */
  region?: RegionToSelect | null;
  /** How the text differs from an edit task's target, by line. */
  diffs?: ReadonlyMap<number, LineDiff>;
  /** Names the text; a new one fades in. */
  textId?: string;
  /** Changes on each mistake, which flashes the editor. */
  flash?: number;
}) {
  const { lines, cursor, mode } = state;
  const byLine = new Map<number, Map<number, Mark>>();
  for (const [key, mark] of marks ?? []) {
    const [line = 0, col = 0] = key.split(":").map(Number);
    const row = byLine.get(line) ?? new Map<number, Mark>();
    row.set(col, mark);
    byLine.set(line, row);
  }
  const { tabstop } = state.options;
  const rowsOf = (selection: Selection | null | undefined) =>
    selection ? selectionRows(lines, selection, tabstop) : null;
  const selectedRows = rowsOf(selectionOf(state));
  const regionRows = rowsOf(region?.selection);
  const style = cursorStyle(state);
  const gutter = Math.max(3, String(lines.length).length);
  const current = lines[cursor.line] ?? "";
  return (
    <div
      className="buffer"
      data-mode={mode}
      data-focused={focused}
      data-mistakes={flash}
    >
      {flash > 0 && (
        <span key={flash} className="mistake-flash" aria-hidden="true" />
      )}
      <div className="lines" key={textId}>
        {lines.map((text, index) => (
          <div
            // Rows are positional: a line's identity is its index.
            key={index}
            className={index === cursor.line ? "row current" : "row"}
            data-testid="row"
          >
            <span
              className="number"
              style={{ width: `${gutter + 1}ch` }}
              data-testid="line-number"
            >
              {lineNumber(index, cursor.line)}
            </span>
            <span className="text">
              <LineText
                text={text}
                line={index}
                cursorCol={index === cursor.line ? cursor.col : null}
                cursorStyle={style}
                tabstop={tabstop}
                marks={byLine.get(index)}
                region={regionRows?.get(index)}
                selected={selectedRows?.get(index)}
                diff={diffs?.get(index)}
              />
            </span>
          </div>
        ))}
        {Array.from(
          { length: Math.max(0, MAX_LINES - lines.length) },
          (_, i) => (
            <div key={`end-${i}`} className="row end" aria-hidden="true">
              ~
            </div>
          ),
        )}
      </div>
      <div className="status">
        <span className="mode" data-testid="mode">
          {MODE_NAMES[mode]}
        </span>
        {region && (
          <span className="region-tag" data-testid="region-tag">
            {regionTag(region.selection.mode, region.purpose)}
          </span>
        )}
        <span className="showcmd" data-testid="showcmd">
          {formatKeys(state.pending)}
        </span>
        <span className="ruler" data-testid="ruler">
          {ruler(current, cursor.line, cursor.col, !style.tabEnd, tabstop)}
        </span>
      </div>
    </div>
  );
}
