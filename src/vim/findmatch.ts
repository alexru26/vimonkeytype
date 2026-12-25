/**
 * The built-in `%`, which Vim flavor uses (Neovim's default matchit plugin
 * replaces it there). Ported from Neovim's `findmatchlimit` in `search.c`
 * with the default 'matchpairs' (`(:),{:},[:]`) and 'cpoptions' (no `%` or
 * `M`), for a buffer that is not Lisp.
 */
import type { Pos } from "./motions";
import { charAt, isWhite, nextCol, prevCol } from "./text";

type Lines = readonly string[];

const PAIRS: readonly (readonly [string, string])[] = [
  ["(", ")"],
  ["{", "}"],
  ["[", "]"],
];

/** Neovim's `find_mps_values` without `switchit`. */
function mpsValues(
  initc: string,
): { findc: string; backwards: boolean } | null {
  for (const [open, close] of PAIRS) {
    if (initc === open) return { findc: close, backwards: false };
    if (initc === close) return { findc: open, backwards: true };
  }
  return null;
}

function skipwhite(line: string, col: number): number {
  while (isWhite(line.charAt(col))) col++;
  return col;
}

/** True when the character before `col` is `ch`; `prev` gets its column. */
function checkPrevcol(
  line: string,
  col: number,
  ch: string,
): { found: boolean; prev: number } {
  const prev = col > 0 ? prevCol(line, col) : -1;
  return { found: prev >= 0 && line.charAt(prev) === ch, prev };
}

/** How many backslashes come right before `col`. */
function backslashesBefore(line: string, col: number): number {
  let count = 0;
  for (let c = col; ;) {
    const { found, prev } = checkPrevcol(line, c, "\\");
    if (!found) break;
    count++;
    c = prev;
  }
  return count;
}

/** Neovim's `skip_string`: past a "string" or a 'c' character at `p`. */
function skipString(line: string, start: number): number {
  let p = start;
  for (; ; p++) {
    const c = line.charAt(p);
    if (c === "'") {
      if (p + 1 >= line.length) break;
      let i = 2;
      if (line.charAt(p + 1) === "\\" && p + 2 < line.length) {
        i++;
        while (/[0-9]/.test(line.charAt(p + i - 1))) i++;
      }
      if (p + i - 1 < line.length && line.charAt(p + i) === "'") {
        p += i;
        continue;
      }
    } else if (c === '"') {
      for (++p; p < line.length; p++) {
        if (line.charAt(p) === "\\" && p + 1 < line.length) p++;
        else if (line.charAt(p) === '"') break;
      }
      if (line.charAt(p) === '"') continue;
    } else if (c === "R" && line.charAt(p + 1) === '"') {
      const delim = p + 2;
      const paren = line.indexOf("(", delim);
      if (paren !== -1) {
        const d = line.slice(delim, paren);
        for (p += 3; p < line.length; p++) {
          if (
            line.charAt(p) === ")" &&
            line.startsWith(d, p + 1) &&
            line.charAt(p + d.length + 1) === '"'
          ) {
            p += d.length + 1;
            break;
          }
        }
        if (line.charAt(p) === '"') continue;
      }
    }
    break;
  }
  if (p >= line.length) p--;
  return p;
}

/** Neovim's `is_pos_in_string`: `line[col]` is inside a C string. */
function isPosInString(line: string, col: number): boolean {
  let p = 0;
  for (; p < line.length && p < col; p++) p = skipString(line, p);
  return !(p <= col);
}

/** Neovim's `check_linecomment`: the column of a `//` comment, or -1. */
function checkLinecomment(line: string): number {
  let p = line.indexOf("/");
  while (p !== -1) {
    if (
      line.charAt(p + 1) === "/" &&
      (p === 0 || line.charAt(p - 1) !== "*" || line.charAt(p + 2) !== "*") &&
      !isPosInString(line, p)
    )
      return p;
    p = line.indexOf("/", p + 1);
  }
  return -1;
}

export interface Match {
  readonly pos: Pos;
  /** The match is a `#if` line: the motion is linewise. */
  readonly linewise: boolean;
}

/**
 * Neovim's `findmatch(oap, NUL)`: the match of the bracket, comment or
 * preprocessor line under or after the cursor, or null.
 */
export function findMatch(lines: Lines, cursor: Pos): Match | null {
  const pos = { line: cursor.line, col: cursor.col };
  let linep = lines[pos.line] ?? "";
  let initc = "";
  let findc = "";
  let backwards = false;
  let hashDir = 0;
  let commentDir = 0;
  let matchEscaped = 0;
  let count = 0;

  const ptr0 = skipwhite(linep, 0);
  if (linep.charAt(ptr0) === "#" && pos.col <= ptr0) {
    const ptr = skipwhite(linep, ptr0 + 1);
    if (
      linep.startsWith("if", ptr) ||
      linep.startsWith("endif", ptr) ||
      linep.startsWith("el", ptr)
    )
      hashDir = 1;
  } else if (linep.charAt(pos.col) === "/") {
    if (linep.charAt(pos.col + 1) === "*") {
      commentDir = 1;
      backwards = false;
      pos.col++;
    } else if (pos.col > 0 && linep.charAt(pos.col - 1) === "*") {
      commentDir = -1;
      backwards = true;
      pos.col--;
    }
  } else if (linep.charAt(pos.col) === "*") {
    if (linep.charAt(pos.col + 1) === "/") {
      commentDir = -1;
      backwards = true;
    } else if (pos.col > 0 && linep.charAt(pos.col - 1) === "/") {
      commentDir = 1;
      backwards = false;
    }
  }

  if (!hashDir && !commentDir) {
    if (pos.col >= linep.length && pos.col > 0)
      pos.col = prevCol(linep, pos.col);
    for (;;) {
      initc = charAt(linep, pos.col);
      if (initc === "") break;
      const found = mpsValues(initc);
      if (found) {
        findc = found.findc;
        backwards = found.backwards;
        break;
      }
      pos.col = nextCol(linep, pos.col);
    }
    if (!findc) {
      if (linep.charAt(skipwhite(linep, 0)) === "#") hashDir = 1;
      else return null;
    } else {
      matchEscaped = backslashesBefore(linep, pos.col) & 1;
    }
  }

  if (hashDir) {
    const ptr = skipwhite(linep, skipwhite(linep, 0) + 1);
    if (linep.startsWith("if", ptr) || linep.startsWith("el", ptr)) hashDir = 1;
    else if (linep.startsWith("endif", ptr)) hashDir = -1;
    else return null;
    pos.col = 0;
    for (;;) {
      if (hashDir > 0) {
        if (pos.line === lines.length - 1) break;
      } else if (pos.line === 0) break;
      pos.line += hashDir;
      linep = lines[pos.line] ?? "";
      const hash = skipwhite(linep, 0);
      if (linep.charAt(hash) !== "#") continue;
      pos.col = hash;
      const word = skipwhite(linep, hash + 1);
      const is = (s: string): boolean => linep.startsWith(s, word);
      if (hashDir > 0) {
        if (is("if")) count++;
        else if (is("el")) {
          if (count === 0) return { pos, linewise: true };
        } else if (is("endif")) {
          if (count === 0) return { pos, linewise: true };
          count--;
        }
      } else if (is("if")) {
        if (count === 0) return { pos, linewise: true };
        count--;
      } else if (is("endif")) count++;
    }
    return null;
  }

  let doQuotes = -1;
  let atStart = 0;
  let startInQuotes: boolean | null = null;
  let inquote = false;
  let matchPos: Pos | null = null;
  let commentCol = -1;
  if (backwards && commentDir) commentCol = checkLinecomment(linep);
  /** `comment_col` compared as Neovim does, where none is MAXCOL. */
  const beforeComment = (col: number, orEqual: boolean): boolean =>
    commentCol === -1 || (orEqual ? col <= commentCol : col < commentCol);

  for (;;) {
    if (backwards) {
      if (pos.col === 0) {
        if (pos.line === 0) break;
        pos.line--;
        linep = lines[pos.line] ?? "";
        pos.col = linep.length;
        doQuotes = -1;
        if (commentDir) commentCol = checkLinecomment(linep);
      } else {
        pos.col = prevCol(linep, pos.col);
      }
    } else if (pos.col >= linep.length) {
      if (pos.line === lines.length - 1) break;
      pos.line++;
      linep = lines[pos.line] ?? "";
      pos.col = 0;
      doQuotes = -1;
    } else {
      pos.col = nextCol(linep, pos.col);
    }

    if (commentDir) {
      if (commentDir === 1) {
        if (
          linep.charAt(pos.col) === "*" &&
          linep.charAt(pos.col + 1) === "/"
        ) {
          pos.col++;
          return { pos, linewise: false };
        }
      } else {
        if (pos.col === 0) continue;
        if (
          linep.charAt(pos.col - 1) === "/" &&
          linep.charAt(pos.col) === "*" &&
          (pos.col === 1 || linep.charAt(pos.col - 2) !== "*") &&
          beforeComment(pos.col, false)
        ) {
          count++;
          matchPos = { line: pos.line, col: pos.col - 1 };
        } else if (
          linep.charAt(pos.col - 1) === "*" &&
          linep.charAt(pos.col) === "/"
        ) {
          if (count > 0 && matchPos) return { pos: matchPos, linewise: false };
          if (
            pos.col > 1 &&
            linep.charAt(pos.col - 2) === "/" &&
            beforeComment(pos.col, true)
          ) {
            pos.col -= 2;
            return { pos, linewise: false };
          }
          return null;
        }
      }
      continue;
    }

    if (doQuotes === -1) {
      // Count the quotes in the line, skipping \" and '"'.
      atStart = doQuotes;
      let p = 0;
      for (; p < linep.length; p++) {
        if (p === pos.col + (backwards ? 1 : 0)) atStart = doQuotes & 1;
        if (
          linep.charAt(p) === '"' &&
          (p === 0 ||
            linep.charAt(p - 1) !== "'" ||
            linep.charAt(p + 1) !== "'")
        )
          doQuotes++;
        if (linep.charAt(p) === "\\" && p + 1 < linep.length) p++;
      }
      doQuotes &= 1;
      if (!doQuotes) {
        inquote = false;
        if (linep.charAt(p - 1) === "\\") {
          doQuotes = 1;
          if (startInQuotes === null) {
            inquote = true;
            startInQuotes = true;
          } else if (backwards) {
            inquote = true;
          }
        }
        if (pos.line > 0) {
          const prev = lines[pos.line - 1] ?? "";
          if (prev !== "" && prev.charAt(prev.length - 1) === "\\") {
            doQuotes = 1;
            if (startInQuotes === null) {
              inquote = atStart !== 0;
              if (inquote) startInQuotes = true;
            } else if (!backwards) {
              inquote = true;
            }
          }
        }
      }
    }
    if (startInQuotes === null) startInQuotes = false;

    const c = charAt(linep, pos.col);
    if (c === "") {
      if (pos.col === 0 || linep.charAt(pos.col - 1) !== "\\") {
        inquote = false;
        startInQuotes = false;
      }
      continue;
    }
    if (c === '"') {
      if (doQuotes) {
        let col = pos.col - 1;
        while (col >= 0 && linep.charAt(col) === "\\") col--;
        if (((pos.col - 1 - col) & 1) === 0) {
          inquote = !inquote;
          startInQuotes = false;
        }
      }
      continue;
    }
    if (c === "'") {
      // Skip 'x' and '\x', but not a lone quote as in jon's.
      if (backwards) {
        if (pos.col > 1) {
          if (linep.charAt(pos.col - 2) === "'") {
            pos.col -= 2;
            continue;
          }
          if (
            linep.charAt(pos.col - 2) === "\\" &&
            pos.col > 2 &&
            linep.charAt(pos.col - 3) === "'"
          ) {
            pos.col -= 3;
            continue;
          }
        }
      } else if (pos.col + 1 < linep.length) {
        if (
          linep.charAt(pos.col + 1) === "\\" &&
          pos.col + 2 < linep.length &&
          linep.charAt(pos.col + 3) === "'"
        ) {
          pos.col += 3;
          continue;
        }
        if (linep.charAt(pos.col + 2) === "'") {
          pos.col += 2;
          continue;
        }
      }
    }
    if ((!inquote || startInQuotes) && (c === initc || c === findc)) {
      if ((backslashesBefore(linep, pos.col) & 1) === matchEscaped) {
        if (c === initc) count++;
        else {
          if (count === 0) return { pos, linewise: false };
          count--;
        }
      }
    }
  }

  if (commentDir === -1 && count > 0 && matchPos)
    return { pos: matchPos, linewise: false };
  return null;
}
