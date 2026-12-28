/** Texts and tasks for tests. */
import { CORPUS } from "@/content/corpus";
import type { Snippet } from "@/content/snippet";
import { createState, feedKeys, parseKeys, type Position } from "@/vim";
import { practiceOptions } from "./movement";
import type { EditTask } from "./task";

const LANGUAGE = "typescript";

/** The short curated text with this id. */
export function curatedText(id: string): Snippet {
  const snippet = CORPUS.find((s) => s.id === id);
  if (!snippet) throw new Error(`No text ${id}`);
  return snippet;
}

/** The edit task whose hint is `keys`, typed at `start` on `lines`. */
export function editTask(
  lines: readonly string[],
  start: Position,
  keys: string,
): EditTask {
  const options = practiceOptions("neovim", LANGUAGE);
  const end = feedKeys(createState(lines, start, options), keys);
  const hint = [{ keys: parseKeys(keys), groups: [] }];
  return {
    kind: "edit",
    snippetId: "",
    language: LANGUAGE,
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
