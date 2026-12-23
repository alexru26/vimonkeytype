/**
 * Cursor motions, ported from Neovim's C sources (`textobject.c`, `search.c`,
 * `normal.c`, `memline.c`). Function names follow Neovim's so the two can be
 * compared side by side. Every function works on a mutable `Pos` and returns
 * whether it succeeded; a failed motion may still have moved the position,
 * exactly as in Neovim.
 */
import { charAt, charClass, isWhite, lastCol, nextCol, prevCol } from "./text";

export interface Pos {
  line: number;
  col: number;
}

type Lines = readonly string[];

function lineAt(lines: Lines, line: number): string {
  return lines[line] ?? "";
}

export function isBefore(a: Pos, b: Pos): boolean {
  return a.line < b.line || (a.line === b.line && a.col < b.col);
}

export function samePos(a: Pos, b: Pos): boolean {
  return a.line === b.line && a.col === b.col;
}

/** The character at `p`, or "" on the end of the line (Neovim's NUL). */
export function gchar(lines: Lines, p: Pos): string {
  return charAt(lineAt(lines, p.line), p.col);
}

/**
 * Steps forward one character. Returns 0 when it moved within the line, 2
 * when it landed on the end of the line, 1 when it went to the next line and
 * -1 at the end of the buffer.
 */
export function inc(lines: Lines, p: Pos): -1 | 0 | 1 | 2 {
  const text = lineAt(lines, p.line);
  if (p.col < text.length) {
    p.col = nextCol(text, p.col);
    return p.col < text.length ? 0 : 2;
  }
  if (p.line < lines.length - 1) {
    p.line++;
    p.col = 0;
    return 1;
  }
  return -1;
}

/**
 * Steps back one character. Returns 0 within the line, 1 when it went to the
 * end of the previous line and -1 at the start of the buffer.
 */
export function dec(lines: Lines, p: Pos): -1 | 0 | 1 {
  if (p.col > 0) {
    p.col = prevCol(lineAt(lines, p.line), p.col);
    return 0;
  }
  if (p.line > 0) {
    p.line--;
    p.col = lineAt(lines, p.line).length;
    return 1;
  }
  return -1;
}

/** Like `inc`, but skips over the end of a non-empty line. */
export function incl(lines: Lines, p: Pos): -1 | 0 | 1 | 2 {
  let r = inc(lines, p);
  if (r >= 1 && p.col > 0) r = inc(lines, p);
  return r;
}

/** Like `dec`, but skips over the end of a non-empty line. */
export function decl(lines: Lines, p: Pos): -1 | 0 | 1 {
  let r = dec(lines, p);
  if (r === 1 && p.col > 0) r = dec(lines, p);
  return r;
}

function isLineEmpty(lines: Lines, line: number): boolean {
  return lineAt(lines, line) === "";
}

/** Word class of the character at `p`; every non-blank is 1 for WORDs. */
export function cls(lines: Lines, p: Pos, bigword: boolean): number {
  const c = gchar(lines, p);
  if (c === " " || c === "\t" || c === "") return 0;
  const cl = charClass(c);
  return cl !== 0 && bigword ? 1 : cl;
}

/** `w` and `W`. */
export function fwdWord(
  lines: Lines,
  p: Pos,
  count: number,
  bigword: boolean,
  eol: boolean,
): boolean {
  while (--count >= 0) {
    const sclass = cls(lines, p, bigword);
    const lastLine = p.line === lines.length - 1;
    let i = inc(lines, p);
    if (i === -1 || (i >= 1 && lastLine)) return false;
    if (i >= 1 && eol && count === 0) return true;
    if (sclass !== 0) {
      while (cls(lines, p, bigword) === sclass) {
        i = inc(lines, p);
        if (i === -1 || (i >= 1 && eol && count === 0)) return true;
      }
    }
    while (cls(lines, p, bigword) === 0) {
      if (p.col === 0 && isLineEmpty(lines, p.line)) break;
      i = inc(lines, p);
      if (i === -1 || (i >= 1 && eol && count === 0)) return true;
    }
  }
  return true;
}

/** Moves while the class stays `cclass`. True when it hit a buffer edge. */
function skipChars(
  lines: Lines,
  p: Pos,
  cclass: number,
  forward: boolean,
  bigword: boolean,
): boolean {
  while (cls(lines, p, bigword) === cclass) {
    if ((forward ? inc(lines, p) : dec(lines, p)) === -1) return true;
  }
  return false;
}

/** `b` and `B`. */
export function bckWord(
  lines: Lines,
  p: Pos,
  count: number,
  bigword: boolean,
  stop: boolean,
): boolean {
  while (--count >= 0) {
    const sclass = cls(lines, p, bigword);
    if (dec(lines, p) === -1) return false;
    let finished = false;
    if (!stop || sclass === cls(lines, p, bigword) || sclass === 0) {
      while (cls(lines, p, bigword) === 0) {
        if (p.col === 0 && isLineEmpty(lines, p.line)) {
          finished = true;
          break;
        }
        if (dec(lines, p) === -1) return true;
      }
      if (
        !finished &&
        skipChars(lines, p, cls(lines, p, bigword), false, bigword)
      ) {
        return true;
      }
    }
    if (!finished) inc(lines, p);
    stop = false;
  }
  return true;
}

/** `e` and `E`. */
export function endWord(
  lines: Lines,
  p: Pos,
  count: number,
  bigword: boolean,
  stop: boolean,
  empty: boolean,
): boolean {
  while (--count >= 0) {
    const sclass = cls(lines, p, bigword);
    if (inc(lines, p) === -1) return false;
    let finished = false;
    if (cls(lines, p, bigword) === sclass && sclass !== 0) {
      if (skipChars(lines, p, sclass, true, bigword)) return false;
    } else if (!stop || sclass === 0) {
      while (cls(lines, p, bigword) === 0) {
        if (empty && p.col === 0 && isLineEmpty(lines, p.line)) {
          finished = true;
          break;
        }
        if (inc(lines, p) === -1) return false;
      }
      if (
        !finished &&
        skipChars(lines, p, cls(lines, p, bigword), true, bigword)
      ) {
        return false;
      }
    }
    if (!finished) dec(lines, p);
    stop = false;
  }
  return true;
}

/** `ge` and `gE`. */
export function bckendWord(
  lines: Lines,
  p: Pos,
  count: number,
  bigword: boolean,
  eol: boolean,
): boolean {
  while (--count >= 0) {
    const sclass = cls(lines, p, bigword);
    let i = dec(lines, p);
    if (i === -1) return false;
    if (eol && i === 1) return true;
    if (sclass !== 0) {
      while (cls(lines, p, bigword) === sclass) {
        i = dec(lines, p);
        if (i === -1 || (eol && i === 1)) return true;
      }
    }
    while (cls(lines, p, bigword) === 0) {
      if (p.col === 0 && isLineEmpty(lines, p.line)) break;
      i = dec(lines, p);
      if (i === -1 || (eol && i === 1)) return true;
    }
  }
  return true;
}

/**
 * Moves a position off the end of a non-empty line, onto its last character
 * (Neovim's `adjust_cursor` in normal mode).
 */
export function adjustCursor(lines: Lines, p: Pos): void {
  const text = lineAt(lines, p.line);
  if (p.col > 0 && p.col >= text.length) p.col = lastCol(text);
}

/** Last search done with `f`, `F`, `t` or `T`, repeated by `;` and `,`. */
export interface LastFind {
  readonly char: string;
  readonly forward: boolean;
  readonly till: boolean;
}

/**
 * `f`, `F`, `t`, `T`, `;` and `,` within the line (Neovim's `searchc`).
 * `stop` is false for `;` and `,` after `t`/`T` with a count of 1, so an
 * adjacent match is skipped and the cursor still moves.
 */
export function searchChar(
  line: string,
  col: number,
  find: LastFind,
  count: number,
  stop: boolean,
): number | null {
  const len = line.length;
  while (count-- > 0) {
    for (;;) {
      if (find.forward) {
        col = nextCol(line, col);
        if (col >= len) return null;
      } else {
        if (col === 0) return null;
        col = prevCol(line, col);
      }
      if (line.startsWith(find.char, col) && stop) break;
      stop = true;
    }
  }
  if (find.till) {
    col = find.forward ? prevCol(line, col) : col + find.char.length;
  }
  return col;
}

/**
 * True when line `lnum` starts a paragraph or section (Neovim's `startPS`
 * with the default 'paragraphs' and 'sections').
 */
export function startPS(lines: Lines, lnum: number, para: string): boolean {
  const s = lineAt(lines, lnum);
  const first = s.charAt(0);
  if (first === para || first === "\f") return true;
  if (first === ".") {
    const rest = s.slice(1);
    if (
      inMacro("SHNHH HUnhsh", rest) ||
      (para === "" && inMacro("IPLPPPQPP TPHPLIPpLpItpplpipbp", rest))
    ) {
      return true;
    }
  }
  return false;
}

/** Neovim's `inmacro`: does the nroff macro name in `s` appear in `opt`? */
function inMacro(opt: string, s: string): boolean {
  // Index past the end reads as NUL, like a C string.
  const at = (str: string, i: number): string => str.charAt(i);
  const s0 = at(s, 0);
  const s1 = at(s, 1);
  let i = 0;
  while (i < opt.length) {
    const m0 = at(opt, i);
    const m1 = at(opt, i + 1);
    if (
      (m0 === s0 || (m0 === " " && (s0 === "" || s0 === " "))) &&
      (m1 === s1 ||
        ((m1 === "" || m1 === " ") && (s0 === "" || s1 === "" || s1 === " ")))
    ) {
      return true;
    }
    i++;
    if (at(opt, i) === "") return false;
    i++;
  }
  return false;
}

/**
 * `(` and `)` (Neovim's `findsent`). Moves `cursor` and returns success.
 * `jump` runs just before the cursor moves, where Neovim calls `setpcmark`.
 */
export function findSent(
  lines: Lines,
  cursor: Pos,
  forward: boolean,
  count: number,
  jump?: () => void,
): boolean {
  const func = forward ? incl : decl;
  const pos: Pos = { ...cursor };
  let noskip = false;
  while (count--) {
    const prev: Pos = { ...pos };
    let skipToFound = false;
    if (gchar(lines, pos) === "") {
      do {
        if (func(lines, pos) === -1) break;
      } while (gchar(lines, pos) === "");
      if (forward) skipToFound = true;
    } else if (forward && pos.col === 0 && startPS(lines, pos.line, "")) {
      if (pos.line === lines.length - 1) return false;
      pos.line++;
      skipToFound = true;
    } else if (!forward) {
      decl(lines, pos);
    }

    if (!skipToFound) {
      let foundDot = false;
      for (;;) {
        const c = gchar(lines, pos);
        if (!(isWhite(c) || (c !== "" && ".!?)]\"'".includes(c)))) break;
        const tpos: Pos = { ...pos };
        if (
          decl(lines, tpos) === -1 ||
          (isLineEmpty(lines, tpos.line) && forward)
        )
          break;
        if (foundDot) break;
        if (".!?".includes(c)) foundDot = true;
        const tc = gchar(lines, tpos);
        if (")]\"'".includes(c) && (tc === "" || !".!?)]\"'".includes(tc)))
          break;
        decl(lines, pos);
      }

      const startLine = pos.line;
      for (;;) {
        const c = gchar(lines, pos);
        if (c === "" || (pos.col === 0 && startPS(lines, pos.line, ""))) {
          if (!forward && pos.line !== startLine) pos.line++;
          break;
        }
        if (c === "." || c === "!" || c === "?") {
          const tpos: Pos = { ...pos };
          let atEnd = false;
          let next = "";
          for (;;) {
            if (inc(lines, tpos) === -1) {
              atEnd = true;
              break;
            }
            next = gchar(lines, tpos);
            if (next === "" || !")]\"'".includes(next)) break;
          }
          if (atEnd || next === " " || next === "\t" || next === "") {
            pos.line = tpos.line;
            pos.col = tpos.col;
            if (gchar(lines, pos) === "") inc(lines, pos);
            break;
          }
        }
        if (func(lines, pos) === -1) {
          if (count) return false;
          noskip = true;
          break;
        }
      }
    }

    // found:
    while (!noskip) {
      const c = gchar(lines, pos);
      if (c !== " " && c !== "\t") break;
      if (incl(lines, pos) === -1) break;
    }
    if (prev.line === pos.line && prev.col === pos.col) {
      if (func(lines, pos) === -1) {
        if (count) return false;
        break;
      }
      count++;
    }
  }
  jump?.();
  cursor.line = pos.line;
  cursor.col = pos.col;
  return true;
}

/**
 * `{` and `}` (Neovim's `findpar`). Moves `cursor` and returns success.
 * `jump` runs just before the cursor moves, where Neovim calls `setpcmark`.
 */
export function findPar(
  lines: Lines,
  cursor: Pos,
  forward: boolean,
  count: number,
  jump?: () => void,
): boolean {
  const dir = forward ? 1 : -1;
  let curr = cursor.line;
  while (count--) {
    let didSkip = false;
    for (let first = true; ; first = false) {
      if (lineAt(lines, curr) !== "") didSkip = true;
      if (!first && didSkip && startPS(lines, curr, "")) break;
      curr += dir;
      if (curr < 0 || curr >= lines.length) {
        if (count) return false;
        curr -= dir;
        break;
      }
    }
  }
  jump?.();
  cursor.line = curr;
  const text = lineAt(lines, curr);
  cursor.col = curr === lines.length - 1 && forward ? lastCol(text) : 0;
  return true;
}

/** `{count}%`: the line `count` percent into the buffer (0-based). */
export function percentLine(lineCount: number, count: number): number {
  const lnum = Math.floor((lineCount * count + 99) / 100);
  return Math.min(Math.max(lnum, 1), lineCount) - 1;
}

/** A start, middle or end pattern of a matchit group. */
type Matcher = (line: string, col: number) => number | null;

interface MatchGroup {
  ini: Matcher;
  mid: Matcher | null;
  fin: Matcher;
}

function literal(text: string): Matcher {
  return (line, col) => (line.startsWith(text, col) ? col + text.length : null);
}

function isKeywordAt(line: string, col: number): boolean {
  const ch = charAt(line, col);
  return ch !== "" && charClass(ch) >= 2;
}

/**
 * `#\s*{word}` with an optional suffix, and optionally followed by a word
 * boundary (`\>`), as in matchit's preprocessor group.
 */
function directive(
  word: string,
  optional: readonly string[],
  boundary: boolean,
): Matcher {
  return (line, col) => {
    if (line.charAt(col) !== "#") return null;
    let i = col + 1;
    while (isWhite(line.charAt(i))) i++;
    if (!line.startsWith(word, i)) return null;
    i += word.length;
    for (const suffix of optional) {
      if (line.startsWith(suffix, i)) {
        const end = i + suffix.length;
        if (!boundary || !isKeywordAt(line, end)) return end;
      }
    }
    if (boundary && isKeywordAt(line, i)) return null;
    return i;
  };
}

/**
 * The groups matchit uses with Neovim's defaults and no filetype: the
 * 'matchpairs' brackets, C comments and preprocessor conditionals.
 */
const MATCH_GROUPS: readonly MatchGroup[] = [
  { ini: literal("("), mid: null, fin: literal(")") },
  { ini: literal("{"), mid: null, fin: literal("}") },
  { ini: literal("["), mid: null, fin: literal("]") },
  { ini: literal("/*"), mid: null, fin: literal("*/") },
  {
    ini: directive("if", ["ndef", "def"], false),
    mid: (line, col) =>
      directive("else", [], true)(line, col) ??
      directive("elif", ["ndef", "def"], true)(line, col),
    fin: directive("endif", [], true),
  },
];

/**
 * Every pattern in matchit's `s:all` order (start, middles, end of each
 * group), tagged with its group.
 */
const ALL_PATTERNS: readonly {
  group: MatchGroup;
  role: "ini" | "mid" | "fin";
  match: Matcher;
}[] = MATCH_GROUPS.flatMap((group) => [
  { group, role: "ini" as const, match: group.ini },
  ...(group.mid ? [{ group, role: "mid" as const, match: group.mid }] : []),
  { group, role: "fin" as const, match: group.fin },
]);

interface Token {
  start: number;
  end: number;
  role: "ini" | "mid" | "fin";
}

/** First pattern that matches at `col`, in `s:all` order. */
function tokenAt(
  line: string,
  col: number,
): { group: MatchGroup; role: "ini" | "mid" | "fin"; end: number } | null {
  for (const { group, role, match } of ALL_PATTERNS) {
    const end = match(line, col);
    if (end !== null) return { group, role, end };
  }
  return null;
}

/**
 * Non-overlapping matches of the group's patterns in a line, scanning left to
 * right the way Neovim's search does with the `c` flag in 'cpoptions'.
 */
function groupTokens(
  line: string,
  group: MatchGroup,
  withMid: boolean,
): Token[] {
  const tokens: Token[] = [];
  let col = 0;
  while (col < line.length) {
    let end = group.ini(line, col);
    let role: Token["role"] = "ini";
    if (end === null) {
      end = group.fin(line, col);
      role = "fin";
    }
    if (end === null && withMid && group.mid) {
      end = group.mid(line, col);
      role = "mid";
    }
    if (end === null) {
      col = nextCol(line, col);
      continue;
    }
    tokens.push({ start: col, end, role });
    col = Math.max(end, nextCol(line, col));
  }
  return tokens;
}

/**
 * `%` as Neovim runs it by default, through the matchit plugin: jump to the
 * other end of the bracket, comment or `#if` block under or after the cursor.
 * Unlike Vim's built-in `%`, quotes and escapes are not special. `onWord`
 * runs when there is a word to match, before searching for its other end.
 */
export function matchPair(
  lines: Lines,
  cursor: Pos,
  onWord?: () => void,
): boolean {
  const line = lineAt(lines, cursor.line);
  // Prefer a match that covers the cursor and starts closest to it, else the
  // first match after the cursor.
  let chosen: { start: number; group: MatchGroup; role: Token["role"] } | null =
    null;
  for (let col = 0; col < line.length; col = nextCol(line, col)) {
    const t = tokenAt(line, col);
    if (t && col <= cursor.col && t.end > cursor.col) {
      chosen = { start: col, group: t.group, role: t.role };
    }
  }
  if (!chosen) {
    for (let col = 0; col < line.length; col = nextCol(line, col)) {
      const t = tokenAt(line, col);
      if (t && t.end > cursor.col) {
        chosen = { start: col, group: t.group, role: t.role };
        break;
      }
    }
  }
  if (!chosen) return false;
  // matchit sets the jump mark with `m'` once it has a word to match.
  onWord?.();

  const forward = chosen.role !== "fin";
  const found = searchPair(
    lines,
    { line: cursor.line, col: chosen.start },
    chosen.group,
    forward,
  );
  if (!found) return false;
  cursor.line = found.line;
  cursor.col = found.col;
  return true;
}

/**
 * The end of the matchit word at `pos` (after `%` found it), such as the
 * column after a comment end or `#endif`, or after the character there.
 */
export function matchTokenEnd(lines: Lines, pos: Pos): number {
  const line = lineAt(lines, pos.line);
  return tokenAt(line, pos.col)?.end ?? nextCol(line, pos.col);
}

/** Vim's `searchpair()` with no skip expression and no wrapping. */
function searchPair(
  lines: Lines,
  from: Pos,
  group: MatchGroup,
  forward: boolean,
): Pos | null {
  let nest = 1;
  // Middles only count at the outer level and only when searching forward.
  const midAllowed = (): boolean => forward && nest === 1;
  let lnum = from.line;
  let col = from.col;
  for (;;) {
    const tokens = groupTokens(lineAt(lines, lnum), group, midAllowed());
    const candidates = forward
      ? tokens.filter((t) => lnum !== from.line || t.start > col)
      : tokens.filter((t) => lnum !== from.line || t.start < col).reverse();
    let advanced = false;
    for (const t of candidates) {
      if (t.role === "mid" && !midAllowed()) continue;
      const nested = forward ? t.role === "ini" : t.role === "fin";
      if (nested) {
        nest++;
      } else {
        nest--;
      }
      if (nest === 0) return { line: lnum, col: t.start };
      // The set of patterns changed with the nesting; rescan from here.
      from = { line: lnum, col: t.start };
      col = t.start;
      advanced = true;
      break;
    }
    if (advanced) continue;
    lnum += forward ? 1 : -1;
    if (lnum < 0 || lnum >= lines.length) return null;
    from = { line: lnum, col: forward ? -1 : Number.MAX_SAFE_INTEGER };
    col = from.col;
  }
}
