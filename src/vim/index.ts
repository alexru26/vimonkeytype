/**
 * A vim engine that follows Neovim's default behavior, apart from the indent
 * options a state is created with. States are immutable: `feed` returns a
 * new state and never changes the one it was given.
 */
import { Editor, NEOVIM_OPTIONS, createState } from "./editor";
import { insertKey } from "./insert";
import { parseKeys, type Key } from "./keys";
import { normalKey, type CommandFilter, type NormalCommand } from "./normal";
import type { EditorState } from "./state";

export interface StepResult {
  readonly state: EditorState;
  /** A complete normal-mode command that `allows` rejected, or null. */
  readonly blocked: NormalCommand | null;
}

/**
 * Applies one key, running only the normal-mode commands `allows` accepts.
 * Counts, `<Esc>` and typing in insert mode are never filtered.
 */
export function step(
  state: EditorState,
  key: Key,
  allows?: CommandFilter,
): StepResult {
  const editor = new Editor(state);
  let blocked: NormalCommand | null = null;
  if (editor.mode === "insert") insertKey(editor, key);
  else blocked = normalKey(editor, key, allows);
  return { state: editor.toState(), blocked };
}

/** Applies one key. */
export function feed(state: EditorState, key: Key): EditorState {
  return step(state, key).state;
}

/** Applies keys written in vim notation, such as `3wihello<Esc>`. */
export function feedKeys(state: EditorState, notation: string): EditorState {
  return parseKeys(notation).reduce(feed, state);
}

export { NEOVIM_OPTIONS, createState };
export { formatKeys, isPrintable, parseKeys, type Key } from "./keys";
export {
  NORMAL_COMMANDS,
  parseNormal,
  type CommandFilter,
  type NormalCommand,
  type ParsedCommand,
} from "./normal";
export type { EditorOptions, EditorState, Mode, Position } from "./state";
export { MAXCOL } from "./text";
