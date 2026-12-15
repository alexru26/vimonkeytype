/**
 * A vim engine that follows Neovim's default behavior, apart from the indent
 * options a state is created with. States are immutable: `feed` returns a
 * new state and never changes the one it was given.
 */
import { Editor, NEOVIM_OPTIONS, createState } from "./editor";
import { insertKey } from "./insert";
import { parseKeys, type Key } from "./keys";
import { normalKey } from "./normal";
import type { EditorState } from "./state";

/** Applies one key. */
export function feed(state: EditorState, key: Key): EditorState {
  const editor = new Editor(state);
  if (editor.mode === "insert") insertKey(editor, key);
  else normalKey(editor, key);
  return editor.toState();
}

/** Applies keys written in vim notation, such as `3wihello<Esc>`. */
export function feedKeys(state: EditorState, notation: string): EditorState {
  return parseKeys(notation).reduce(feed, state);
}

export { NEOVIM_OPTIONS, createState };
export { formatKeys, isPrintable, parseKeys, type Key } from "./keys";
export { NORMAL_COMMANDS, parseNormal, type NormalCommand } from "./normal";
export type { EditorOptions, EditorState, Mode, Position } from "./state";
export { MAXCOL } from "./text";
