/**
 * A vim engine that follows Neovim's default behavior, apart from the indent
 * options a state is created with. States are immutable: `feed` returns a
 * new state and never changes the one it was given.
 */
import {
  Editor,
  NEOVIM_OPTIONS,
  VIM_OPTIONS,
  createState,
  flavorOptions,
  isVisualMode,
} from "./editor";
import { insertKey } from "./insert";
import { parseKeys, type Key } from "./keys";
import {
  INSERT_KEYS,
  parseNormal,
  type CommandFilter,
  type NormalCommand,
} from "./commands";
import { normalKey } from "./normal";
import type { EditorState } from "./state";

const INSERT_KEY_SET = new Set<string>(INSERT_KEYS);

export interface StepResult {
  readonly state: EditorState;
  /** A complete command that `allows` rejected, or null. */
  readonly blocked: NormalCommand | null;
}

/**
 * Applies one key, running only the commands `allows` accepts: normal and
 * Visual mode commands, text objects, and the insert-mode keys in
 * `INSERT_KEYS`.
 * Counts, `<Esc>`, typing and `<BS>` in insert mode are never filtered, and
 * neither are the keys `.` replays.
 */
export function step(
  state: EditorState,
  key: Key,
  allows?: CommandFilter,
): StepResult {
  const editor = new Editor(state);
  let blocked: NormalCommand | null = null;
  if (editor.inserting) {
    const insertCommand = `i_${key}`;
    if (
      allows &&
      INSERT_KEY_SET.has(insertCommand) &&
      !allows(insertCommand as NormalCommand)
    )
      blocked = insertCommand as NormalCommand;
    else insertKey(editor, key);
  } else {
    blocked = normalKey(editor, key, allows);
  }
  return { state: editor.toState(), blocked };
}

/** True while an operator waits for its motion, as after `d` or `c2`. */
export function operatorPending(state: EditorState): boolean {
  if (state.mode !== "normal" || state.pending.length === 0) return false;
  const result = parseNormal(state.pending);
  return result.status === "incomplete" && result.operator;
}

/** Applies one key. */
export function feed(state: EditorState, key: Key): EditorState {
  return step(state, key).state;
}

/** Applies keys written in vim notation, such as `3wihello<Esc>`. */
export function feedKeys(state: EditorState, notation: string): EditorState {
  return parseKeys(notation).reduce(feed, state);
}

export {
  NEOVIM_OPTIONS,
  VIM_OPTIONS,
  createState,
  flavorOptions,
  isVisualMode,
};
export { formatKeys, isPrintable, parseKeys, type Key } from "./keys";
export {
  INSERT_KEYS,
  MOTIONS,
  NORMAL_COMMANDS,
  OPERATORS,
  TEXT_OBJECTS,
  VISUAL_MODES,
  commandKeys,
  commandParts,
  parseNormal,
  parseVisual,
  visualPart,
  type CommandFilter,
  type MotionCommand,
  type NormalCommand,
  type ParsedCommand,
  type ParsedMotion,
  type ParsedVisual,
  type TextObject,
  type VisualCommand,
} from "./commands";
export type {
  EditorOptions,
  EditorState,
  Flavor,
  Mode,
  Position,
  Register,
  RegisterName,
  VisualMode,
} from "./state";
export {
  blockColumns,
  sameSelection,
  selectedLines,
  selectionOf,
  selectionRows,
  withSelection,
  type SelectedRow,
  type Selection,
} from "./selection";
export { MAXCOL } from "./text";
