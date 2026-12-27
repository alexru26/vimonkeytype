/**
 * A vim engine that follows the default behavior of Neovim, or of Vim with
 * the `vim` flavor (see `Flavor`), apart from the options a state is created
 * with. States are immutable: `feed` returns a new state and never changes
 * the one it was given.
 */
import {
  Editor,
  NEOVIM_OPTIONS,
  VIM_OPTIONS,
  cleanJumplist,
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
import { anyKey, parseContext, runCmdline, runStuffed } from "./normal";
import { insertCheck, updateTopline, validateCursor } from "./screen";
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
 * neither are the keys `.` or a macro replays.
 */
export function step(
  state: EditorState,
  key: Key,
  allows?: CommandFilter,
): StepResult {
  const editor = new Editor(state);
  editor.message = null;
  let blocked: NormalCommand | null = null;
  // Neovim records the keys as typed, before mappings and commands.
  if (editor.recording !== null)
    editor.recording = {
      ...editor.recording,
      keys: [...editor.recording.keys, key],
    };
  if (editor.inserting) {
    const insertCommand = `i_${key}`;
    // A register name after `<C-r>` is no command of its own.
    if (
      allows &&
      editor.insert?.ctrlR === null &&
      INSERT_KEY_SET.has(insertCommand) &&
      !allows(insertCommand as NormalCommand)
    )
      blocked = insertCommand as NormalCommand;
    else insertKey(editor, key);
  } else {
    blocked = anyKey(editor, key, allows);
  }
  // A blocked command never ran, so a macro being recorded leaves it out:
  // the keys typed for it so far and this one.
  if (blocked && editor.recording !== null) {
    const typed = editor.inserting
      ? 1
      : (state.cmdline?.typed ?? state.pending.length) + 1;
    const keys = editor.recording.keys;
    editor.recording = {
      ...editor.recording,
      keys: [
        ...keys.slice(0, Math.max(0, keys.length - typed)),
        // The `:` that ended Visual mode still does so in the macro.
        ...(state.cmdline?.visual ? [":", "<C-u>", "<BS>"] : []),
      ],
    };
  }
  runStuffed(editor);
  editor.executing = false;
  // Neovim's `normal_check` and `insert_check` show the cursor before the
  // next key, except while typing the text of a counted insert. The command
  // line keeps the window as it was (see `incsearch` for its view).
  if (editor.insert) insertCheck(editor);
  else if (editor.mode !== "cmdline") {
    updateTopline(editor);
    validateCursor(editor);
  }
  return { state: editor.toState(), blocked };
}

/** True while an operator waits for its motion, as after `d` or `c2`. */
export function operatorPending(state: EditorState): boolean {
  if (state.mode !== "normal" || state.pending.length === 0) return false;
  const result = parseNormal(state.pending, parseContext(state));
  return result.status === "incomplete" && result.operator;
}

/** Applies one key. */
export function feed(state: EditorState, key: Key): EditorState {
  return step(state, key).state;
}

/** Runs an ex command line in normal mode, as typed after `:`. */
export function runEx(state: EditorState, line: string): EditorState {
  const editor = new Editor(state);
  editor.message = null;
  runCmdline(editor, line);
  updateTopline(editor);
  validateCursor(editor);
  return editor.toState();
}

/** Applies keys written in vim notation, such as `3wihello<Esc>`. */
export function feedKeys(state: EditorState, notation: string): EditorState {
  return parseKeys(notation).reduce(feed, state);
}

export {
  NEOVIM_OPTIONS,
  VIM_OPTIONS,
  cleanJumplist,
  createState,
  flavorOptions,
  isVisualMode,
};
export { formatKeys, isPrintable, parseKeys, type Key } from "./keys";
export {
  EX_PARTS,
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
export { lastPattern } from "./search";
export { MAXCOL } from "./text";
export {
  incsearch,
  searchHighlights,
  type IncsearchMatch,
  type LineMatches,
  substitutePreview,
  type SubstitutePreview,
} from "./incsearch";
