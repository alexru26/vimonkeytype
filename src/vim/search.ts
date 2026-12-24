/**
 * Searching with a pattern: `/`, `?`, `n`, `N`, `*`, `#`, `g*` and `g#`,
 * ported from Neovim's `search.c` (`do_search`, `searchit`,
 * `search_regcomp`, `skip_regexp_ex`) and `normal.c` (`normal_search`,
 * `nv_next`, `nv_ident`, `find_ident_at_pos`).
 *
 * A pattern matches within one line (see `regex.ts`), so a match never
 * spans lines. 'wrapscan' is always on, and 'magic' too.
 */
import { countKeys } from "./commands";
import { Editor, MAXCOL } from "./editor";
import type { Key } from "./keys";
import { decl, incl, type Pos } from "./motions";
import type { OpArg } from "./operators";
import { compileRegex, execRegex, skipAnyof, type RegexMatch } from "./regex";
import { reachesLineEnds, selectionRows } from "./selection";
import { updateTopline } from "./screen";
import type { EditorState, Position, SearchOffset, VisualMode } from "./state";
import { charClass, isWordChar, nextCol, prevCol } from "./text";

/** No offset, searching forward (Neovim's initial `spats[0].off`). */
export const NO_OFFSET: SearchOffset = {
  dir: "/",
  line: false,
  end: false,
  off: 0,
};

/** Options of `searchit` (Neovim's `SEARCH_*` flags). */
interface SearchitOptions {
  /** Put the cursor at the end of the match (`SEARCH_END`). */
  readonly end?: boolean;
  /** Accept a match at the start position (`SEARCH_START`). */
  readonly start?: boolean;
  /** Do not apply an offset (`SEARCH_NOOF`). */
  readonly noOffset?: boolean;
  /** Do not remember the pattern (`SEARCH_KEEP`). */
  readonly keep?: boolean;
  /** Give an error when there is no match (`SEARCH_MSG`). */
  readonly message?: boolean;
}

/** What `searchit` tells besides the match position. */
interface SearchitState {
  /** The search went past an end of the buffer (`sa_wrapped`). */
  wrapped: boolean;
  /** Just after the last match (`search_match_endcol`). */
  matchEnd?: Pos;
}

/** Neovim's `skip_regexp_ex`: where the pattern typed after `/` ends. */
export function skipRegexp(
  pat: string,
  delim: string,
): { readonly end: number; readonly pattern: string } {
  let magic = 3;
  let out = "";
  let p = 0;
  while (p < pat.length) {
    const c = pat[p] ?? "";
    if (c === delim) break;
    if (
      (c === "[" && magic >= 3) ||
      (c === "\\" && pat[p + 1] === "[" && magic <= 2)
    ) {
      const from = c === "[" ? p + 1 : p + 2;
      const close = skipAnyof(pat, from);
      out += pat.slice(p, close);
      p = close;
      if (p >= pat.length) break;
      out += pat[p] ?? "";
      p++;
      continue;
    }
    if (c === "\\" && p + 1 < pat.length) {
      const next = pat[p + 1] ?? "";
      // "\?" in a backward search is a literal "?".
      if (delim === "?" && next === "?") out += next;
      else out += c + next;
      p += 2;
      if (next === "v") magic = 4;
      else if (next === "V") magic = 1;
      continue;
    }
    const cp = pat.codePointAt(p) ?? 0;
    const ch = String.fromCodePoint(cp);
    out += ch;
    p += ch.length;
  }
  return { end: p, pattern: out };
}

/**
 * Neovim's `searchit` for patterns within one line: the start of the
 * `count`th match after (or before) `pos`, which it moves there. Returns
 * whether it found one, and sets `wrapped` when the search went past an
 * end of the buffer.
 */
function searchit(
  editor: Editor,
  pos: Pos,
  forward: boolean,
  pat: string,
  count: number,
  options: SearchitOptions,
  state: SearchitState,
): boolean {
  const regex = searchRegcomp(editor, pat, options);
  if (regex === null) return false;
  const lines = editor.lines;
  const lineCount = lines.length;
  let found = false;
  let firstMatch = true;
  do {
    let startCharLen: number;
    if (pos.col === MAXCOL) startCharLen = 0;
    else if (pos.line >= 0 && pos.line < lineCount && pos.col < MAXCOL - 2) {
      const text = lines[pos.line] ?? "";
      startCharLen =
        text.length <= pos.col ? 1 : nextCol(text, pos.col) - pos.col;
    } else startCharLen = 1;
    const extraCol = forward
      ? options.start
        ? 0
        : startCharLen
      : options.start
        ? startCharLen
        : 0;
    const start = { ...pos };
    found = false;
    let atFirstLine = true;
    if (pos.line < 0) {
      pos.line = 0;
      pos.col = 0;
      atFirstLine = false;
    }
    let lnum: number;
    if (!forward && start.col === 0 && !options.start) {
      lnum = pos.line - 1;
      atFirstLine = false;
    } else {
      lnum = pos.line;
    }
    for (let loop = 0; loop <= 1; loop++) {
      for (
        ;
        lnum >= 0 && lnum < lineCount;
        lnum += forward ? 1 : -1, atFirstLine = false
      ) {
        const text = lines[lnum] ?? "";
        const first = execRegex(regex, text, 0);
        if (first) {
          let match: RegexMatch = first;
          if (forward && atFirstLine) {
            let ok = true;
            while (
              options.end && firstMatch
                ? match.end <= start.col + extraCol
                : match.start - (match.start >= text.length ? 1 : 0) <
                  start.col + extraCol
            ) {
              // 'cpoptions' has "c": go on after the match.
              let matchcol: number = match.end;
              if (matchcol === match.start && matchcol < text.length)
                matchcol = nextCol(text, matchcol);
              if (matchcol === 0 && options.start) break;
              const next: RegexMatch | null =
                matchcol < text.length
                  ? execRegex(regex, text, matchcol)
                  : null;
              if (next === null) {
                ok = false;
                break;
              }
              match = next;
            }
            if (!ok) continue;
          }
          if (!forward) {
            let ok = false;
            let best = match;
            for (;;) {
              if (
                loop ||
                (options.end
                  ? lnum < start.line ||
                    (lnum === start.line &&
                      match.end - 1 < start.col + extraCol)
                  : lnum < start.line ||
                    (lnum === start.line && match.start < start.col + extraCol))
              ) {
                ok = true;
                best = match;
              } else break;
              let matchcol: number = best.end;
              if (matchcol === best.start && matchcol < text.length)
                matchcol = nextCol(text, matchcol);
              const next: RegexMatch | null =
                matchcol < text.length
                  ? execRegex(regex, text, matchcol)
                  : null;
              if (next === null) break;
              match = next;
            }
            if (!ok) continue;
            match = best;
          }
          if (options.end && !options.noOffset && match.start !== match.end) {
            pos.line = lnum;
            if (match.end === 0) {
              if (pos.line > 0) {
                pos.line--;
                pos.col = (lines[pos.line] ?? "").length;
              }
            } else {
              pos.col = prevCol(text, match.end);
            }
          } else {
            pos.line = lnum;
            pos.col = match.start;
          }
          state.matchEnd = { line: lnum, col: match.end };
          found = true;
          firstMatch = false;
          break;
        }
        if (loop && lnum === start.line) break;
      }
      atFirstLine = false;
      if (found || loop) break;
      lnum = forward ? 0 : lineCount - 1;
      state.wrapped = true;
    }
  } while (--count > 0 && found);

  if (!found) {
    if (options.message)
      editor.emsg(`E486: Pattern not found: ${lastUsedPattern(editor, pat)}`);
    return false;
  }
  if (pos.line >= lineCount) {
    pos.line = lineCount - 1;
    const text = lines[pos.line] ?? "";
    pos.col = text.length > 0 ? prevCol(text, text.length) : 0;
  }
  return true;
}

/** The pattern a search used, for its messages (Neovim's `mr_pattern`). */
function lastUsedPattern(editor: Editor, pat: string): string {
  return pat === "" ? (editor.search.pattern ?? "") : pat;
}

/**
 * Neovim's `search_regcomp`: compiles `pat`, or the last search pattern
 * when it is empty, and remembers it. Gives the error and returns null when
 * it does not compile.
 */
function searchRegcomp(editor: Editor, pat: string, options: SearchitOptions) {
  let pattern = pat;
  let noSmartcase = editor.searchNoSmartcase;
  if (pattern === "") {
    if (editor.search.pattern === null) {
      editor.emsg("E35: No previous regular expression");
      return null;
    }
    pattern = editor.search.pattern;
    noSmartcase = editor.search.noSmartcase;
  }
  if (!options.keep) {
    // Neovim's `save_re_pat`.
    editor.search = {
      ...editor.search,
      pattern,
      noSmartcase,
      noHlsearch: false,
    };
  }
  const result = compileRegex(pattern, {
    ignorecase: editor.options.ignorecase,
    smartcase: editor.options.smartcase && !noSmartcase,
  });
  if (!result.ok) {
    editor.emsg(result.error);
    return null;
  }
  return result.regex;
}

/** Options of `doSearch` (Neovim's `SEARCH_*` flags). */
interface DoSearchOptions {
  /** Search the other way (`N`, `SEARCH_REV`). */
  readonly reverse?: boolean;
  /** Set the previous context mark (`SEARCH_MARK`). */
  readonly mark?: boolean;
  /** Do not apply the offset (`SEARCH_NOOF`), as for 'incsearch'. */
  readonly noOffset?: boolean;
  /** Keep the last pattern and offset (`SEARCH_KEEP`). */
  readonly keep?: boolean;
  /** Accept a match at the cursor (`SEARCH_START`). */
  readonly start?: boolean;
  /** Give no error when nothing matches (no `SEARCH_MSG`). */
  readonly quiet?: boolean;
  readonly state?: SearchitState;
}

/** The offset typed after a pattern, from `p` in `pat`. */
function parseOffset(
  pat: string,
  from: number,
  dir: "/" | "?",
): { offset: SearchOffset; next: number } {
  let p = from;
  const at = (i: number): string => pat[i] ?? "";
  const digit = (i: number): boolean => /\d/.test(at(i));
  let line = false;
  let end = false;
  let off = 0;
  if (at(p) === "+" || at(p) === "-" || digit(p)) {
    line = true;
  } else if (at(p) === "e" || at(p) === "s" || at(p) === "b") {
    if (at(p) === "e") end = true;
    p++;
  }
  if (digit(p) || at(p) === "+" || at(p) === "-") {
    if (digit(p) || digit(p + 1)) {
      // `atol`: a sign, then the digits.
      const m = /^[+-]?\d*/.exec(pat.slice(p))?.[0] ?? "";
      off = Number.parseInt(m, 10) || 0;
    } else {
      off = at(p) === "-" ? -1 : 1;
    }
    p++;
    while (digit(p)) p++;
  }
  return { offset: { dir, line, end, off }, next: p };
}

/**
 * Neovim's `do_search`: `pat` is what was typed after `/` or `?`, which may
 * end in an offset (`/foo/e+1`) and go on with another search
 * (`/foo/;/bar`), or null to repeat the last search (`n`). `dirc` is the
 * direction typed, or null for the last one. Moves the cursor to the match
 * and returns 0 when not found, 1 when found and 2 when found with a line
 * offset.
 */
export function doSearch(
  editor: Editor,
  oap: OpArg | null,
  dirc: "/" | "?" | null,
  pattern: string | null,
  count: number,
  options: DoSearchOptions = {},
): 0 | 1 | 2 {
  const state: SearchitState = options.state ?? { wrapped: false };
  const oldOffset = editor.search.offset;
  const pos: Pos = { ...editor.cursor };
  let dir: "/" | "?";
  if (dirc === null) {
    dir = oldOffset.dir;
  } else {
    dir = dirc;
    editor.search = { ...editor.search, offset: { ...oldOffset, dir } };
  }
  if (options.reverse) dir = dir === "/" ? "?" : "/";
  let delim = dirc ?? dir;
  if (!options.keep) editor.search = { ...editor.search, noHlsearch: false };
  const finish = (result: 0 | 1 | 2): 0 | 1 | 2 => {
    if (options.keep) editor.search = { ...editor.search, offset: oldOffset };
    return result;
  };

  let pat = pattern;
  let retval: 0 | 1 | 2 = 0;
  for (;;) {
    let searchstr = pat ?? "";
    if (pat === null || pat === "" || pat.startsWith(delim)) {
      if (editor.search.pattern === null) {
        editor.emsg("E35: No previous regular expression");
        return finish(0);
      }
      searchstr = "";
    }
    if (pat !== null && pat !== "") {
      // Look for a new offset after the end of the pattern.
      const skipped = skipRegexp(pat, delim);
      let p = skipped.end;
      if (!pat.startsWith(delim)) searchstr = skipped.pattern;
      if (pat[p] === delim) p++;
      const parsed = parseOffset(pat, p, editor.search.offset.dir);
      editor.search = { ...editor.search, offset: parsed.offset };
      pat = pat.slice(parsed.next);
    }
    const offset = editor.search.offset;
    const chained = pat?.startsWith(";") ?? false;

    // A character offset is taken off the start, so the search does not
    // stick at "?pat?e+2" or "/pat/s-2".
    if (!offset.line && offset.off !== 0 && pos.col < MAXCOL - 2) {
      if (offset.off > 0) {
        let c = offset.off;
        for (; c > 0; c--) if (decl(editor.lines, pos) === -1) break;
        if (c > 0) {
          pos.line = -1;
          pos.col = MAXCOL;
        }
      } else {
        let c = offset.off;
        for (; c < 0; c++) if (incl(editor.lines, pos) === -1) break;
        if (c < 0) {
          pos.line = editor.lineCount;
          pos.col = 0;
        }
      }
    }

    const noOffset = (options.noOffset ?? false) && !chained;
    const found = searchit(
      editor,
      pos,
      dir === "/",
      searchstr,
      count,
      {
        end: offset.end,
        message: !options.quiet,
        noOffset,
        keep: options.keep ?? false,
        start: options.start ?? false,
      },
      state,
    );
    if (!found) return finish(0);
    if (offset.end && oap) oap.inclusive = true;
    retval = 1;
    if (!noOffset) {
      if (offset.line) {
        pos.line = Math.min(
          Math.max(pos.line + offset.off, 0),
          editor.lineCount - 1,
        );
        pos.col = 0;
        retval = 2;
      } else if (pos.col < MAXCOL - 2) {
        let c = offset.off;
        if (c > 0) {
          while (c-- > 0) if (incl(editor.lines, pos) === -1) break;
        } else {
          while (c++ < 0) if (decl(editor.lines, pos) === -1) break;
        }
      }
    }
    if (!chained || pat === null) break;
    const next = pat.charAt(1);
    if (next !== "/" && next !== "?") {
      editor.emsg("E386: Expected '?' or '/'  after ';'");
      return finish(0);
    }
    dir = next;
    delim = next;
    pat = pat.slice(2);
  }
  if (options.mark) editor.setPcmark();
  editor.cursor = pos;
  editor.setCurswant = true;
  return finish(retval);
}

/**
 * Neovim's `normal_search`: a search as a motion, exclusive, or linewise
 * with a line offset. Returns what `doSearch` does.
 */
export function normalSearch(
  editor: Editor,
  oap: OpArg,
  dir: "/" | "?" | null,
  pat: string | null,
  count1: number,
  options: {
    readonly reverse?: boolean;
    readonly mark?: boolean;
    readonly state?: { wrapped: boolean };
  },
): 0 | 1 | 2 {
  oap.motionType = "char";
  oap.inclusive = false;
  oap.useRegOne = true;
  editor.setCurswant = true;
  const result = doSearch(editor, oap, dir, pat, count1, options);
  if (result === 2) oap.motionType = "line";
  // "/$" may put the cursor after the end of the line.
  editor.checkCursor();
  return result;
}

/** `n` and `N`: Neovim's `nv_next`. */
export function searchNext(
  editor: Editor,
  oap: OpArg,
  count1: number,
  reverse: boolean,
): boolean {
  const old = { ...editor.cursor };
  const state = { wrapped: false };
  const result = normalSearch(editor, oap, null, null, count1, {
    reverse,
    mark: true,
    state,
  });
  if (
    result === 1 &&
    !state.wrapped &&
    old.line === editor.cursor.line &&
    old.col === editor.cursor.col
  ) {
    // An offset kept the cursor on the last match: search once more.
    normalSearch(editor, oap, null, null, count1 + 1, { reverse, mark: true });
  }
  return result !== 0;
}

/**
 * Neovim's `find_ident_at_pos` with `FIND_IDENT | FIND_STRING`: the
 * keyword under or after the cursor, or else the non-blank text. Returns
 * its start and end columns, or null with an error.
 */
function findIdent(editor: Editor): { start: number; end: number } | null {
  const ptr = editor.text;
  const startcol = editor.cursor.col;
  let col = 0;
  let thisClass = 0;
  let i = 0;
  for (; i < 2; i++) {
    col = startcol;
    while (col < ptr.length) {
      thisClass = charClass(charAtCol(ptr, col));
      if (thisClass !== 0 && (i === 1 || thisClass !== 1)) break;
      col = nextCol(ptr, col);
    }
    thisClass = col < ptr.length ? charClass(charAtCol(ptr, col)) : 0;
    while (col > 0 && thisClass !== 0) {
      const prev = prevCol(ptr, col);
      const prevClass = charClass(charAtCol(ptr, prev));
      // FIND_IDENT is set, so any change of class ends the identifier.
      if (thisClass !== prevClass) break;
      col = prev;
    }
    thisClass = Math.min(thisClass, 2);
    if (thisClass === 2) break;
  }
  if (col >= ptr.length || (i === 0 && thisClass !== 2)) {
    editor.emsg("E348: No string under cursor");
    return null;
  }
  const first = charClass(charAtCol(ptr, col));
  let end = col;
  while (
    end < ptr.length &&
    (i === 0
      ? charClass(charAtCol(ptr, end)) === first
      : charClass(charAtCol(ptr, end)) !== 0)
  )
    end = nextCol(ptr, end);
  return { start: col, end };
}

function charAtCol(line: string, col: number): string {
  const cp = line.codePointAt(col);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

/** `*`, `#`, `g*` and `g#`: Neovim's `nv_ident`. */
export function searchIdent(
  editor: Editor,
  oap: OpArg,
  command: "*" | "#" | "g*" | "g#",
  count1: number,
): boolean {
  const ident = findIdent(editor);
  if (ident === null) return false;
  const text = editor.text;
  const word = text.slice(ident.start, ident.end);
  const gCmd = command.startsWith("g");
  const back = command.endsWith("#");
  editor.setPcmark();
  editor.cursor.col = ident.start;
  let pattern = !gCmd && isWordChar(charAtCol(text, ident.start)) ? "\\<" : "";
  const special = back ? "/?.*~[^$\\" : "/.*~[^$\\";
  for (const ch of word) pattern += special.includes(ch) ? `\\${ch}` : ch;
  if (!gCmd && isWordChar(charAtCol(text, prevCol(text, ident.end))))
    pattern += "\\>";
  // `*` never uses 'smartcase'.
  editor.searchNoSmartcase = true;
  const result = normalSearch(
    editor,
    oap,
    back ? "?" : "/",
    pattern,
    count1,
    {},
  );
  editor.searchNoSmartcase = false;
  return result !== 0;
}

/**
 * Neovim's default Visual mode `*` and `#` (`_visual_search` in
 * `_defaults.lua`): the selected text, escaped and very nomagic, becomes the
 * last search pattern, and the keys returned (`<Esc>{count}n`) search for it.
 * A selection over more than one line makes a pattern with `\n`, which the
 * engine does not support.
 */
export function visualSearchKeys(
  editor: Editor,
  forward: boolean,
  count1: number,
): Key[] {
  const anchor = editor.visual.anchor ?? editor.cursor;
  const mode = editor.mode as VisualMode;
  const selection = {
    mode,
    anchor,
    cursor: editor.cursor,
    toLineEnd: reachesLineEnds(mode, editor),
  };
  const rows = selectionRows(editor.lines, selection, editor.options.tabstop);
  const chunks: string[] = [];
  for (const [line, row] of rows)
    chunks.push(
      (editor.lines[line] ?? "")
        .slice(row.from, row.to)
        .replaceAll("\\", "\\\\"),
    );
  const pattern = chunks.join("\\n");
  if (pattern === "") {
    editor.message = "E348: No string under cursor";
    return ["<Esc>"];
  }
  // `setreg('/')` and `v:searchforward`.
  editor.search = {
    ...editor.search,
    pattern: `\\V${pattern}`,
    noSmartcase: false,
    offset: { ...NO_OFFSET, dir: forward ? "/" : "?" },
  };
  // Searching backward from the end of the selection finds itself first.
  const pos = editor.cursor;
  let count = count1;
  if (
    !forward &&
    (pos.line > anchor.line ||
      (mode === "visual" && pos.line === anchor.line && pos.col > anchor.col) ||
      (mode === "visual-line" && pos.col !== 0) ||
      (mode === "visual-block" && pos.col > anchor.col))
  )
    count++;
  return ["<Esc>", ...countKeys(count), "n"];
}

/** Where 'incsearch' shows the match for the pattern being typed. */
export interface IncsearchMatch {
  readonly start: Position;
  /** Just after the match. */
  readonly end: Position;
  /** The first line in the window while the match shows. */
  readonly topline: number;
}

/**
 * Neovim's `may_do_incsearch_highlighting`: the match of the pattern on the
 * open command line, searching from the cursor without the offset, and the
 * window that shows it; null when nothing matches. Like Neovim, it changes
 * nothing: the cursor and window go back when the line is entered.
 */
export function incsearch(state: EditorState): IncsearchMatch | null {
  const { cmdline } = state;
  if (cmdline === null || cmdline.text === "") return null;
  const editor = new Editor(state);
  const searched: SearchitState = { wrapped: false };
  const found = doSearch(
    editor,
    null,
    cmdline.type,
    cmdline.text,
    cmdline.count,
    {
      noOffset: true,
      keep: true,
      quiet: true,
      state: searched,
    },
  );
  if (found === 0 || searched.matchEnd === undefined) return null;
  const start = { ...editor.cursor };
  editor.view = { ...editor.view, valid: false };
  updateTopline(editor);
  return { start, end: searched.matchEnd, topline: editor.view.topline };
}

/** The matches to highlight on one line, as `[start, end)` columns. */
export type LineMatches = readonly (readonly [number, number])[];

/**
 * What 'hlsearch' highlights on lines `from` to `to`: every match of the
 * last search pattern, unless `:nohlsearch` hid it, or of the pattern being
 * typed while the command line is open. Empty without 'hlsearch'. Matches
 * that take no characters show nothing, as in Neovim.
 */
export function searchHighlights(
  state: EditorState,
  from: number,
  to: number,
): Map<number, LineMatches> {
  const found = new Map<number, LineMatches>();
  if (!state.options.hlsearch) return found;
  const typing = state.cmdline !== null;
  const pattern = typing
    ? (state.cmdline?.text ?? "")
    : state.search.noHlsearch
      ? ""
      : (state.search.pattern ?? "");
  if (pattern === "") return found;
  const noSmartcase = typing ? false : state.search.noSmartcase;
  const compiled = compileRegex(pattern, {
    ignorecase: state.options.ignorecase,
    smartcase: state.options.smartcase && !noSmartcase,
  });
  if (!compiled.ok) return found;
  for (let line = Math.max(0, from); line <= to; line++) {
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
