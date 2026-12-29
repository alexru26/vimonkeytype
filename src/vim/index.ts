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
import { parseKeys, type Key } from "./keys";
import {
  parseNormal,
  type CommandFilter,
  type NormalCommand,
} from "./commands";
import { anyKey, parseContext, runCmdline, runStuffed } from "./normal";
import { insertCheck, updateTopline, validateCursor } from "./screen";
import type { EditorState } from "./state";

export interface StepResult {
  readonly state: EditorState;
  /** A complete command that `allows` rejected, or null. */
  readonly blocked: NormalCommand | null;
  /**
   * A command failed or was blocked, which drops the rest of the mapping
   * that typed it (Neovim's `flush_buffers`).
   */
  readonly failed: boolean;
}

/**
 * Applies one key, running only the commands `allows` accepts: normal and
 * Visual mode commands, text objects, ex commands, and the insert-mode keys
 * in `INSERT_KEYS`.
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
  // Neovim records the keys as typed, before mappings and commands. Here the
  // person's own mappings have already run (see `nextKey`), so a macro holds
  // what the mappings typed, which differs from Neovim on purpose.
  if (editor.recording !== null)
    editor.recording = {
      ...editor.recording,
      keys: [...editor.recording.keys, key],
    };
  const blocked = anyKey(editor, key, allows);
  let failed = blocked !== null || editor.flushed;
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
  runStuffed(editor, undefined, () => (failed = true));
  editor.executing = false;
  // Neovim's `normal_check` and `insert_check` show the cursor before the
  // next key, except while typing the text of a counted insert. The command
  // line keeps the window as it was (see `incsearch` for its view).
  if (editor.insert) insertCheck(editor);
  else if (editor.mode !== "cmdline") {
    updateTopline(editor);
    validateCursor(editor);
  }
  return { state: editor.toState(), blocked, failed };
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
export {
  MAPPING_TIMEOUT_MS,
  NO_TYPEAHEAD,
  keysFor,
  nextKey,
  parseMappings,
  typeKey,
  withoutMapped,
  type Mapping,
  type MappingProblem,
  type Typeahead,
} from "./mappings";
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
export { surroundHighlights } from "./surround";
export { MAXCOL } from "./text";
export {
  incsearch,
  searchHighlights,
  type IncsearchMatch,
  type LineMatches,
  substitutePreview,
  type SubstitutePreview,
} from "./incsearch";
