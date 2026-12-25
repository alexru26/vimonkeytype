/** Tasks for tests, made from the keys that solve them. */
import { snippetLanguage } from "@/content/snippets";
import { createState, feedKeys, parseKeys, type Position } from "@/vim";
import { practiceOptions } from "./movement";
import type { EditTask } from "./task";

/** The edit task whose hint is `keys`, typed at `start` on `lines`. */
export function editTask(
  snippetId: string,
  lines: readonly string[],
  start: Position,
  keys: string,
): EditTask {
  const options = practiceOptions("neovim", snippetLanguage(snippetId));
  const end = feedKeys(createState(lines, start, options), keys);
  const hint = [{ keys: parseKeys(keys), groups: [] }];
  return {
    kind: "edit",
    snippetId,
    lines,
    start,
    topline: 0,
    hint,
    optimal: hint[0]?.keys.length ?? 0,
    groups: [],
    end: end.cursor,
    target: end.lines,
    shape: "fixed",
    edits: 1,
    visual: null,
  };
}
