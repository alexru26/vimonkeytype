import { Fragment, type ReactNode } from "react";
import {
  formatKeys,
  incsearch,
  isVisualMode,
  searchHighlights,
  selectionOf,
  selectionRows,
  surroundHighlights,
  type EditorState,
  type Key,
  type LineMatches,
  type Mode,
  type Position,
  type SelectedRow,
  type Selection,
  type SubstitutePreview,
  type VisualMode,
} from "@/vim";
import { BREAK, type LineDiff, type TextDiff } from "./diffView";
import { layoutLine, lineNumber, printable, ruler, type Cell } from "./layout";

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
  /** Part of a match 'hlsearch' shows, or of a `:s` preview. */
  readonly search: boolean;
  /** Part of the match 'incsearch' shows while a pattern is typed. */
  readonly current: boolean;
}

const PLAIN: Highlight = {
  mark: undefined,
  region: false,
  selected: false,
  search: false,
  current: false,
};

function sameLook(a: Highlight, b: Highlight): boolean {
  return (
    a.region === b.region &&
    a.selected === b.selected &&
    a.search === b.search &&
    a.current === b.current
  );
}

/** Neighbouring cells with the same highlights. */
function Highlighted({
  highlight: { mark, region, selected, search, current },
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
    ...(search ? ["search"] : []),
    ...(current ? ["incsearch"] : []),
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

/** A character an edit task wants gone. An indent is not struck out. */
function Deleted({
  indent,
  children,
}: {
  indent: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={indent ? "deleted indent" : "deleted"}
      data-testid="deleted"
    >
      {children}
    </span>
  );
}

/** Whether one of `matches` covers the cell at `col`. */
function matched(matches: LineMatches | undefined, col: number): boolean {
  return matches?.some(([from, to]) => col >= from && col < to) ?? false;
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
  search,
  incsearched,
  diff,
}: {
  text: string;
  line: number;
  cursorCol: number | null;
  cursorStyle: CursorStyle;
  tabstop: number;
  marks: ReadonlyMap<number, Mark> | undefined;
  region: SelectedRow | undefined;
  selected: readonly SelectedRow[];
  search: LineMatches | undefined;
  incsearched: LineMatches | undefined;
  diff: LineDiff | undefined;
}): ReactNode {
  const cells = layoutLine(text, tabstop);
  const indent = text.search(/\S|$/);
  const parts: ReactNode[] = [];
  const { bar, tabEnd } = cursorStyle;
  const highlightAt = (col: number): Highlight => ({
    mark: marks?.get(col),
    region: covers(region, col, text.length),
    selected: selected.some((row) => covers(row, col, text.length)),
    search: matched(search, col),
    current: matched(incsearched, col),
  });
  // Cells that look the same are drawn together, from `start` on.
  let run: ReactNode[] = [];
  let runText = "";
  let start = 0;
  let current: Highlight = PLAIN;
  const flushText = (): void => {
    if (runText) run.push(runText);
    runText = "";
  };
  const flush = (): void => {
    flushText();
    if (run.length === 0) return;
    const children = run;
    const key = `run-${parts.length}`;
    parts.push(
      !sameLook(current, PLAIN) || current.mark ? (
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
    if (next.mark || current.mark || !sameLook(next, current)) {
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
    const deleted = diff?.removed || (diff?.deleted.has(col) ?? false);
    const view = deleted ? (
      <Deleted indent={col < indent}>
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

/** Lines an edit task still wants added, each on a row of its own. */
function AddedRows({
  texts,
  gutter,
  tabstop,
}: {
  texts: readonly string[];
  gutter: string;
  tabstop: number;
}) {
  return texts.map((text, i) => (
    // Rows are positional, like those of the text.
    <div key={i} className="row added" data-testid="added">
      <span className="number" style={{ width: gutter }}>
        +
      </span>
      <span className="text" data-testid="ghost">
        {layoutLine(text, tabstop).map((cell) => (
          <CellView key={cell.col} cell={cell} />
        ))}
      </span>
    </div>
  ));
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
 * The match 'incsearch' shows while a pattern is typed, by line, and the
 * window that shows it; nulls otherwise.
 */
function typedMatch(state: EditorState): {
  rows: Map<number, LineMatches>;
  topline: number;
} | null {
  const match = incsearch(state);
  if (!match) return null;
  const rows = new Map<number, LineMatches>();
  addSpan(rows, state.lines, match.start, match.end);
  return { rows, topline: match.topline };
}

/** Adds the text from `start` up to `end` to the matches of its lines. */
function addSpan(
  rows: Map<number, LineMatches>,
  lines: readonly string[],
  start: Position,
  end: Position,
): void {
  for (let line = start.line; line <= end.line; line++) {
    const from = line === start.line ? start.col : 0;
    const to = line === end.line ? end.col : (lines[line] ?? "").length + 1;
    if (to > from) rows.set(line, [...(rows.get(line) ?? []), [from, to]]);
  }
}

/** What a `:s` being typed puts in, by line. */
function previewRows(preview: SubstitutePreview): Map<number, LineMatches> {
  const rows = new Map<number, LineMatches>();
  for (const { start, end } of preview.changed)
    addSpan(rows, preview.lines, start, end);
  return rows;
}

/**
 * Where the task's next target is when the window does not show it: the
 * nearest line above or below the window with a target, a region or a
 * change, or null when one shows or there is none.
 */
function offscreenTarget(
  lines: readonly number[],
  top: number,
  height: number,
): { line: number; below: boolean } | null {
  if (lines.some((line) => line >= top && line < top + height)) return null;
  const above = lines.filter((line) => line < top);
  const below = lines.filter((line) => line >= top + height);
  const up = above.length > 0 ? Math.max(...above) : null;
  const down = below.length > 0 ? Math.min(...below) : null;
  if (up === null && down === null) return null;
  if (down !== null && (up === null || down - top - height < top - up))
    return { line: down, below: true };
  return { line: up ?? 0, below: false };
}

/** What the message area shows: an error or note from the last command. */
function Message({ text }: { text: string }) {
  const error = /^E\d+:/.test(text);
  return (
    <span className={error ? "message error" : "message"} data-testid="message">
      {text}
    </span>
  );
}

/**
 * The editor: hybrid line numbers, text, cursor and a statusline. Like a
 * Neovim window it shows `height` rows from the first line in the window,
 * and rows past the end of the text show `~`, so the editor keeps its size
 * from text to text. Lines to add take the place of `~` rows, and once those
 * run out the editor grows rather than hide text. While a search or an ex
 * command is typed, the statusline shows it, and the text shows what a `:s`
 * would make of it.
 */
export function Buffer({
  state,
  focused,
  marks,
  region,
  exCommand,
  preview,
  diff,
  waiting = [],
  textId,
  flash = 0,
}: {
  state: EditorState;
  focused: boolean;
  marks?: Marks;
  /** The region the task asks to select. */
  region?: RegionToSelect | null;
  /** The ex command the task asks to use, such as `:s`. */
  exCommand?: string | undefined;
  /** What the `:s` being typed would do, shown in place of the text. */
  preview?: SubstitutePreview | null;
  /** How the text shown differs from an edit task's target. */
  diff?: TextDiff;
  /** Keys typed that wait for the rest of a mapping. */
  waiting?: readonly Key[];
  /** Names the text; a new one fades in. */
  textId?: string;
  /** Changes on each mistake, which flashes the editor. */
  flash?: number;
}) {
  const { cursor, mode, cmdline, recording } = state;
  const lines = preview?.lines ?? state.lines;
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
  // What a surround works on shows as selected, as in the plugin.
  const selection = selectionOf(state);
  const selectedRows = (
    selection ? [selection] : surroundHighlights(state)
  ).flatMap((selected) => rowsOf(selected) ?? []);
  const regionRows = rowsOf(region?.selection);
  const style = cursorStyle(state);
  const gutter = `${Math.max(3, String(lines.length).length) + 1}ch`;
  const current = lines[cursor.line] ?? "";
  const { height } = state.options;
  // While a pattern is typed the window shows its match, as in Neovim.
  const typed = cmdline && !preview ? typedMatch(state) : null;
  const top = preview?.topline ?? typed?.topline ?? state.view.topline;
  const shown = lines.slice(top, top + height);
  const search = preview
    ? previewRows(preview)
    : searchHighlights(state, top, top + height - 1);
  // New lines show next to either of the lines they go between.
  const addedAt = (line: number) => diff?.added.get(line) ?? [];
  const bottom = top + shown.length;
  let addedRows = 0;
  for (let line = top; line <= bottom; line++)
    addedRows += addedAt(line).length;
  const wanted = [
    ...[...byLine]
      .filter(([, row]) => [...row.values()].some((m) => m.kind === "target"))
      .map(([line]) => line),
    ...(regionRows ? [...regionRows.keys()] : []),
    ...(diff ? diff.lines.keys() : []),
    ...[...(diff?.added.keys() ?? [])].map((line) =>
      line === bottom ? line - 1 : line,
    ),
  ];
  const away = offscreenTarget(wanted, top, height);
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
      <div
        className="lines"
        key={textId}
        data-topline={top}
        data-region={region?.purpose}
      >
        {shown.map((text, offset) => {
          const index = top + offset;
          return (
            <Fragment key={index}>
              <AddedRows
                texts={addedAt(index)}
                gutter={gutter}
                tabstop={tabstop}
              />
              <div
                // Rows are positional: a line's identity is its index.
                className={[
                  "row",
                  ...(index === cursor.line ? ["current"] : []),
                  ...(diff?.lines.get(index)?.removed ? ["removed"] : []),
                ].join(" ")}
                data-testid="row"
                data-line={index}
              >
                <span
                  className="number"
                  style={{ width: gutter }}
                  data-testid="line-number"
                >
                  {lineNumber(index, cursor.line)}
                </span>
                <span className="text">
                  <LineText
                    text={text}
                    line={index}
                    cursorCol={
                      index === cursor.line && !cmdline ? cursor.col : null
                    }
                    cursorStyle={style}
                    tabstop={tabstop}
                    marks={byLine.get(index)}
                    region={regionRows?.get(index)}
                    selected={selectedRows.flatMap((rows) => {
                      const row = rows.get(index);
                      return row ? [row] : [];
                    })}
                    search={search.get(index)}
                    incsearched={typed?.rows.get(index)}
                    diff={diff?.lines.get(index)}
                  />
                </span>
              </div>
            </Fragment>
          );
        })}
        <AddedRows texts={addedAt(bottom)} gutter={gutter} tabstop={tabstop} />
        {Array.from(
          { length: Math.max(0, height - shown.length - addedRows) },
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
        {cmdline && (
          <span className="cmdline" data-testid="cmdline">
            {cmdline.prompt ?? cmdline.type}
            {printable(cmdline.text)}
            <span className="cmdline-cursor" aria-hidden="true">
              {" "}
            </span>
          </span>
        )}
        {recording && (
          <span className="recording" data-testid="recording">
            recording @{recording.register}
          </span>
        )}
        {region && !cmdline && (
          <span className="region-tag" data-testid="region-tag">
            {regionTag(region.selection.mode, region.purpose)}
          </span>
        )}
        {exCommand && !cmdline && (
          <span className="region-tag" data-testid="region-tag">
            edit with {exCommand}
          </span>
        )}
        {state.message && !cmdline && <Message text={state.message} />}
        {away && !cmdline && (
          <span className="offscreen" data-testid="offscreen">
            {away.below ? "\u2193" : "\u2191"} target on line {away.line + 1}
          </span>
        )}
        <span className="showcmd" data-testid="showcmd">
          {formatKeys([...state.pending, ...waiting])}
        </span>
        <span className="ruler" data-testid="ruler">
          {ruler(current, cursor.line, cursor.col, !style.tabEnd, tabstop)}
        </span>
      </div>
    </div>
  );
}
