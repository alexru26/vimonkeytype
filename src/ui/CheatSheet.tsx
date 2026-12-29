import type { ReactNode } from "react";
import {
  CHEAT_SHEET,
  playExample,
  type CheatExample,
} from "@/skills/cheatsheet";
import type { GroupId } from "@/skills/catalog";
import {
  selectionOf,
  selectionRows,
  type EditorState,
  type Flavor,
} from "@/vim";
import { KeyList } from "./KeyList";

/** An editor's text with its cursor and selection. */
function MiniBuffer({ state }: { state: EditorState }) {
  const { cursor, lines, options } = state;
  const selection = selectionOf(state);
  const rows = selection && selectionRows(lines, selection, options.tabstop);
  return (
    <code className="mini-buffer" data-mode={state.mode}>
      {lines.map((text, line) => {
        const row = rows?.get(line);
        const cells: ReactNode[] = [];
        // A cell past the end holds the cursor of insert mode or a blank line.
        for (let col = 0; col <= text.length; col++) {
          const here = line === cursor.line && col === cursor.col;
          if (col === text.length && !here && text.length > 0) break;
          const selected = row && col >= row.from && col < row.to;
          const name = here ? "mini-cursor" : selected ? "selected" : undefined;
          cells.push(
            <span key={col} className={name}>
              {text.charAt(col) || " "}
            </span>,
          );
        }
        return (
          <span key={line} className="mini-line">
            {cells}
          </span>
        );
      })}
    </code>
  );
}

function Example({
  example,
  flavor,
  keys,
}: {
  example: CheatExample;
  flavor: Flavor;
  /** The keys the entry lists, not shown again when the example types them. */
  keys: string;
}) {
  const { before, after } = playExample(example, flavor);
  return (
    <span className="cheat-example">
      <MiniBuffer state={before} />
      <span className="cheat-typed">
        {example.keys !== keys && <KeyList keys={example.keys} />}
        <span aria-label="becomes">→</span>
      </span>
      <MiniBuffer state={after} />
    </span>
  );
}

/** What each key of a skill does, with an example of each. */
export function CheatSheet({ id, flavor }: { id: GroupId; flavor: Flavor }) {
  return (
    <dl className="cheat-sheet" data-testid="cheat-sheet">
      {CHEAT_SHEET[id].map((entry) => (
        <div key={entry.keys} className="cheat-row">
          <dt>
            <kbd>{entry.keys}</kbd>
          </dt>
          <dd>
            <span className="cheat-does">
              {(flavor === "vim" && entry.inVim) || entry.does}
            </span>
            {entry.example && (
              <Example
                example={entry.example}
                flavor={flavor}
                keys={entry.keys}
              />
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
