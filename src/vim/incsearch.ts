/**
 * What the window shows while the command line is open: where 'incsearch'
 * finds the pattern being typed, what 'hlsearch' highlights, and Neovim's
 * 'inccommand' preview of a `:s`. None of it changes the state.
 */
import { Editor, MAXCOL } from "./editor";
import { matchesEverything, typedPattern, typedSubstitute } from "./ex";
import { compileRegex, execRegex } from "./regex";
import { updateTopline } from "./screen";
import { doSearch, lastPattern, type SearchitState } from "./search";
import type { EditorState, Position, SavedPattern } from "./state";
import {
  hasPattern,
  splitSubstitute,
  substitute,
  type Substituted,
} from "./substitute";

/** Where 'incsearch' shows the match for the pattern being typed. */
export interface IncsearchMatch {
  readonly start: Position;
  /** Just after the match. */
  readonly end: Position;
  /** The first line in the window while the match shows. */
  readonly topline: number;
}

/** The first line in the window once it shows the cursor. */
function toplineNow(editor: Editor): number {
  editor.view = { ...editor.view, valid: false };
  updateTopline(editor);
  return editor.view.topline;
}

/**
 * Neovim's `may_do_incsearch_highlighting`: the match of the pattern on the
 * open command line, searching from the cursor without the offset, and the
 * window that shows it; null when nothing matches. For `:s`, `:g` and `:v`
 * it is the first match in their range. Like Neovim, it changes nothing: the
 * cursor and window go back when the line is entered.
 */
export function incsearch(state: EditorState): IncsearchMatch | null {
  const { cmdline } = state;
  if (cmdline === null || cmdline.type === "@" || cmdline.text === "")
    return null;
  const editor = new Editor(state);
  const searched: SearchitState = { wrapped: false };
  const options = {
    noOffset: true,
    keep: true,
    quiet: true,
    state: searched,
  };
  let found: number;
  if (cmdline.type !== ":") {
    const { type, text, count } = cmdline;
    found = doSearch(editor, null, type, text, count, options);
  } else {
    const typed = typedPattern(editor, cmdline.text);
    if (typed === null) return null;
    const { raw, delim, range } = typed;
    editor.cursor = { ...state.cursor };
    if (range !== null)
      editor.cursor =
        range.first > editor.lineCount
          ? { line: editor.lineCount - 1, col: MAXCOL }
          : { line: Math.max(range.first, 1) - 1, col: 0 };
    found = doSearch(editor, null, "/", raw, 1, {
      ...options,
      delim,
      start: range !== null,
    });
    const lnum = editor.cursor.line + 1;
    if (range !== null && (lnum < range.first || lnum > range.last)) found = 0;
  }
  if (found === 0 || searched.matchEnd === undefined) return null;
  const start = { ...editor.cursor };
  return { start, end: searched.matchEnd, topline: toplineNow(editor) };
}

/** What Neovim shows of a `:s` while it is typed. */
export interface SubstitutePreview {
  /** The text with the matches replaced. */
  readonly lines: readonly string[];
  /** The replacements in `lines`, or the matches while none is typed. */
  readonly changed: readonly Substituted[];
  /** The first line in the window while the preview shows. */
  readonly topline: number;
}

/**
 * Neovim's 'inccommand' (`ex_substitute_preview` and `show_sub`): the text
 * as the `:s` being typed would leave it, or null when there is none to show.
 */
export function substitutePreview(
  state: EditorState,
): SubstitutePreview | null {
  const { cmdline, options } = state;
  if (cmdline?.type !== ":" || options.flavor !== "neovim") return null;
  const editor = new Editor(state);
  const typed = typedSubstitute(editor, cmdline.text);
  if (typed === null || !hasPattern(typed.args)) return null;
  const pieces = splitSubstitute(typed.args);
  if (pieces === null || (pieces.pattern === "" && !pieces.replaces))
    return null;
  const { found } = substitute(editor, { name: "s", ...typed }, true);
  if (found.length === 0) return null;
  // The cursor goes to the match nearest to where it was.
  const nearest = found.find((f) => f.start.line >= state.cursor.line);
  if (nearest) editor.cursor = { ...nearest.start };
  return {
    lines: editor.lines,
    changed: found,
    topline: toplineNow(editor),
  };
}

/** The matches to highlight on one line, as `[start, end)` columns. */
export type LineMatches = readonly (readonly [number, number])[];

/**
 * What 'hlsearch' highlights on lines `from` to `to`: every match of the
 * last pattern, unless `<C-l>` hid it, or of the pattern being typed on the
 * command line. Empty without 'hlsearch'. Matches that take no
 * characters show nothing, as in Neovim.
 */
export function searchHighlights(
  state: EditorState,
  from: number,
  to: number,
): Map<number, LineMatches> {
  const found = new Map<number, LineMatches>();
  if (!state.options.hlsearch) return found;
  const { cmdline } = state;
  let first = Math.max(0, from);
  let last = to;
  let pattern: SavedPattern | null = state.search.noHlsearch
    ? null
    : lastPattern(state);
  // A name typed at a prompt is no pattern.
  if (cmdline?.type === "/" || cmdline?.type === "?") {
    pattern = { text: cmdline.text, noSmartcase: false };
  } else if (cmdline?.type === ":") {
    const typed = typedPattern(new Editor(state), cmdline.text);
    if (typed !== null) {
      pattern =
        typed.text === ""
          ? lastPattern(state)
          : { text: typed.text, noSmartcase: false };
      first = Math.max(first, (typed.range?.first ?? 1) - 1);
      last = Math.min(last, (typed.range?.last ?? Infinity) - 1);
    }
  }
  if (pattern === null || matchesEverything(pattern.text)) return found;
  const compiled = compileRegex(pattern.text, {
    ignorecase: state.options.ignorecase,
    smartcase: state.options.smartcase && !pattern.noSmartcase,
  });
  if (!compiled.ok) return found;
  for (let line = first; line <= last; line++) {
    const text = state.lines[line];
    if (text === undefined) break;
    const matches: [number, number][] = [];
    let col = 0;
    while (col <= text.length) {
      const match = execRegex(compiled.regex, text, col);
      if (!match) break;
      if (match.end > match.start) matches.push([match.start, match.end]);
      col = Math.max(match.end, match.start + 1);
    }
    if (matches.length > 0) found.set(line, matches);
  }
  return found;
}
