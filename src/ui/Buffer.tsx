import type { ReactNode } from "react";
import { formatKeys, type EditorState, type Mode } from "@/vim";
import { layoutLine, lineNumber, ruler, type Cell } from "./layout";

const MODE_NAMES: Record<Mode, string> = {
  normal: "NORMAL",
  insert: "INSERT",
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

/** One line of text, with the cursor drawn on it when it is the cursor line. */
function LineText({
  text,
  line,
  cursorCol,
  mode,
  tabstop,
}: {
  text: string;
  line: number;
  cursorCol: number | null;
  mode: Mode;
  tabstop: number;
}): ReactNode {
  const cells = layoutLine(text, tabstop);
  const parts: ReactNode[] = [];
  let run = "";
  const flush = (): void => {
    if (run) parts.push(run);
    run = "";
  };
  let cursorDrawn = false;
  for (const cell of cells) {
    if (cursorCol === cell.col) {
      flush();
      cursorDrawn = true;
      if (mode === "insert") {
        parts.push(
          <Cursor key="cursor" line={line} col={cell.col}>
            {""}
          </Cursor>,
        );
        parts.push(<CellView key={cell.col} cell={cell} />);
      } else if (cell.tab) {
        // In normal mode Neovim shows the cursor on the last cell of a tab.
        parts.push(" ".repeat(cell.width - 1));
        parts.push(
          <Cursor key="cursor" line={line} col={cell.col}>
            {" "}
          </Cursor>,
        );
      } else {
        parts.push(
          <Cursor key="cursor" line={line} col={cell.col}>
            <CellView cell={cell} />
          </Cursor>,
        );
      }
      continue;
    }
    if (cell.width === 1 || cell.tab) {
      run += cell.text;
    } else {
      flush();
      parts.push(<CellView key={cell.col} cell={cell} />);
    }
  }
  flush();
  if (cursorCol !== null && !cursorDrawn) {
    parts.push(
      <Cursor key="cursor" line={line} col={cursorCol}>
        {mode === "insert" ? "" : " "}
      </Cursor>,
    );
  }
  return parts;
}

/** The editor: hybrid line numbers, text, cursor and a statusline. */
export function Buffer({
  state,
  focused,
}: {
  state: EditorState;
  focused: boolean;
}) {
  const { lines, cursor, mode } = state;
  const { tabstop } = state.options;
  const gutter = Math.max(3, String(lines.length).length);
  const current = lines[cursor.line] ?? "";
  return (
    <div className="buffer" data-mode={mode} data-focused={focused}>
      <div className="lines">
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
                mode={mode}
                tabstop={tabstop}
              />
            </span>
          </div>
        ))}
      </div>
      <div className="status">
        <span className="mode" data-testid="mode">
          {MODE_NAMES[mode]}
        </span>
        <span className="showcmd" data-testid="showcmd">
          {formatKeys(state.pending)}
        </span>
        <span className="ruler" data-testid="ruler">
          {ruler(current, cursor.line, cursor.col, mode === "insert", tabstop)}
        </span>
      </div>
    </div>
  );
}
