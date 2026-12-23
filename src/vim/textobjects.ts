/**
 * Text objects for an operator (`diw`, `ca(`, `yit`) or a Visual selection
 * (`viw`), ported from Neovim's `textobject.c`: `current_word`,
 * `current_sent`, `current_block`, `current_tagblock`, `current_par` and
 * `current_quote`. Each moves the cursor to the end of the object and returns
 * false on failure (a beep), possibly after moving the cursor, as in Neovim.
 *
 * For an operator they fill in its start, motion type and inclusiveness. In
 * Visual mode they select the object by moving the selection's anchor, or
 * extend a selection of more than one character in the direction it goes.
 */
import type { Editor } from "./editor";
import {
  bckWord,
  bckendWord,
  cls,
  dec,
  decl,
  endWord,
  findSent,
  fwdWord,
  gchar,
  inc,
  incl,
  isBefore,
  samePos,
  startPS,
  type Pos,
} from "./motions";
import type { OpArg } from "./operators";
import { charAt, isWhite, nextCol, prevCol } from "./text";

type Lines = readonly string[];

function setPos(target: Pos, source: Pos): void {
  target.line = source.line;
  target.col = source.col;
}

/** Neovim's `inindent(extra)` at `p`. */
function inIndentAt(lines: Lines, p: Pos, extra: number): boolean {
  const text = lines[p.line] ?? "";
  let col = 0;
  while (isWhite(text.charAt(col))) col++;
  return col >= p.col + extra;
}

/** Neovim's `oneleft` without the curswant update. */
function oneLeft(lines: Lines, p: Pos): boolean {
  if (p.col === 0) return false;
  p.col = prevCol(lines[p.line] ?? "", p.col);
  return true;
}

/** Neovim's `back_in_line`: back to the start of the word or white space. */
function backInLine(lines: Lines, p: Pos, bigword: boolean): void {
  const sclass = cls(lines, p, bigword);
  for (;;) {
    if (p.col === 0) break;
    dec(lines, p);
    if (cls(lines, p, bigword) !== sclass) {
      inc(lines, p);
      break;
    }
  }
}

/** Selects from `start` to the cursor, in mode `mode`. */
function selectFrom(
  editor: Editor,
  start: Pos,
  mode: "visual" | "visual-line" = "visual",
): void {
  editor.visual.anchor = { ...start };
  editor.mode = mode;
}

/** `iw`, `aw`, `iW` and `aW`: Neovim's `current_word`. */
function currentWord(
  editor: Editor,
  oap: OpArg,
  count: number,
  include: boolean,
  bigword: boolean,
): boolean {
  const lines = editor.lines;
  const cursor = editor.cursor;
  const visual = editor.visual;
  let inclusive = true;
  let includeWhite = false;
  let startPos = { ...cursor };

  if (!visual.anchor || samePos(cursor, visual.anchor)) {
    backInLine(lines, cursor, bigword);
    startPos = { ...cursor };
    if ((cls(lines, cursor, bigword) === 0) === include) {
      if (!endWord(lines, cursor, 1, bigword, true, true)) return false;
    } else {
      fwdWord(lines, cursor, 1, bigword, true);
      if (cursor.col === 0) decl(lines, cursor);
      else oneLeft(lines, cursor);
      if (include) includeWhite = true;
    }
    if (visual.anchor) visual.anchor = { ...startPos };
    oap.start = startPos;
    oap.motionType = "char";
    count--;
  }

  while (count > 0) {
    inclusive = true;
    if (visual.anchor && isBefore(cursor, visual.anchor)) {
      // With the cursor at the start of the selection, extend backward.
      if (decl(lines, cursor) === -1) return false;
      if (include !== (cls(lines, cursor, bigword) !== 0)) {
        if (!bckWord(lines, cursor, 1, bigword, true)) return false;
      } else {
        if (!bckendWord(lines, cursor, 1, bigword, true)) return false;
        incl(lines, cursor);
      }
      count--;
      continue;
    }
    if (incl(lines, cursor) === -1) return false;
    if (include !== (cls(lines, cursor, bigword) === 0)) {
      if (!fwdWord(lines, cursor, 1, bigword, true) && count > 1) return false;
      if (!oneLeft(lines, cursor)) inclusive = false;
    } else if (!endWord(lines, cursor, 1, bigword, true, true)) {
      return false;
    }
    count--;
  }

  // Without white space after the word, take the white space before it,
  // but not the indent.
  if (
    includeWhite &&
    (cls(lines, cursor, bigword) !== 0 || (cursor.col === 0 && !inclusive))
  ) {
    const p = { ...startPos };
    if (oneLeft(lines, p)) {
      backInLine(lines, p, bigword);
      if (cls(lines, p, bigword) === 0 && p.col > 0) {
        if (visual.anchor) visual.anchor = { ...p };
        else oap.start = p;
      }
    }
  }
  if (editor.mode === "visual-line") editor.mode = "visual";
  oap.inclusive = inclusive;
  return true;
}

/** Neovim's `find_first_blank`: back to the first blank of a blank run. */
function findFirstBlank(lines: Lines, p: Pos): void {
  while (decl(lines, p) !== -1) {
    if (!isWhite(gchar(lines, p))) {
      incl(lines, p);
      break;
    }
  }
}

/** Neovim's `setpcmark` where `findsent` moves the cursor. */
function jumped(editor: Editor): () => void {
  return () => editor.setPcmark();
}

/** Neovim's `findsent_forward`. */
function findSentForward(
  editor: Editor,
  count: number,
  atStartSent: boolean,
): void {
  const { lines, cursor } = editor;
  while (count--) {
    findSent(lines, cursor, true, 1, jumped(editor));
    if (atStartSent) findFirstBlank(lines, cursor);
    if (count === 0 || atStartSent) decl(lines, cursor);
    atStartSent = !atStartSent;
  }
}

/**
 * The part of Neovim's `current_sent` that extends a selection. The cursor
 * is at the start of the sentence after `startPos`, where it was.
 */
function extendSentence(
  editor: Editor,
  startPos: Pos,
  count: number,
  include: boolean,
): void {
  const lines = editor.lines;
  const cursor = editor.cursor;
  const anchor = editor.visual.anchor ?? startPos;
  const pos = { ...startPos };
  // Blanks between sentences count on their own, so `as` takes two steps.
  let todo = include ? count * 2 : count;
  let atStartSent = true;
  if (isBefore(startPos, anchor)) {
    // At the start of the selection: is the cursor in a sentence, or at the
    // start of one or in the blanks before it?
    decl(lines, pos);
    while (isBefore(pos, cursor)) {
      if (!isWhite(gchar(lines, pos))) {
        atStartSent = false;
        break;
      }
      incl(lines, pos);
    }
    if (!atStartSent) {
      findSent(lines, cursor, false, 1, jumped(editor));
      if (samePos(cursor, startPos)) atStartSent = true;
      else findSent(lines, cursor, true, 1, jumped(editor));
    }
    while (todo--) {
      if (atStartSent) findFirstBlank(lines, cursor);
      const white = isWhite(gchar(lines, cursor));
      if (!atStartSent || (!include && !white))
        findSent(lines, cursor, false, 1, jumped(editor));
      atStartSent = !atStartSent;
    }
    return;
  }
  // At the end of the selection: just before a sentence, in the blanks before
  // one, or in a sentence?
  incl(lines, pos);
  if (!samePos(pos, cursor)) {
    atStartSent = false;
    while (isBefore(pos, cursor)) {
      if (!isWhite(gchar(lines, pos))) {
        atStartSent = true;
        break;
      }
      incl(lines, pos);
    }
    if (atStartSent) findSent(lines, cursor, false, 1, jumped(editor));
    else setPos(cursor, startPos);
  }
  findSentForward(editor, todo, atStartSent);
}

/** `is` and `as`: Neovim's `current_sent`. */
function currentSent(
  editor: Editor,
  oap: OpArg,
  count: number,
  include: boolean,
): boolean {
  const lines = editor.lines;
  const cursor = editor.cursor;
  let startPos = { ...cursor };
  const pos = { ...startPos };
  const anchor = editor.visual.anchor;
  findSent(lines, cursor, true, 1, jumped(editor));
  if (anchor && !samePos(startPos, anchor)) {
    extendSentence(editor, startPos, count, include);
    return true;
  }

  // A blank cursor may be just before the next sentence.
  while (isWhite(gchar(lines, pos))) incl(lines, pos);
  let startBlank: boolean;
  if (samePos(pos, cursor)) {
    startBlank = true;
    findFirstBlank(lines, startPos);
  } else {
    startBlank = false;
    findSent(lines, cursor, false, 1, jumped(editor));
    startPos = { ...cursor };
  }
  const ncount = include ? count * 2 : count - (startBlank ? 1 : 0);
  if (ncount > 0) findSentForward(editor, ncount, true);
  else decl(lines, cursor);

  if (include) {
    // With the blanks before the sentence, leave out the ones after it.
    // Without blanks after it, take the ones before it.
    if (startBlank) {
      findFirstBlank(lines, cursor);
      if (isWhite(gchar(lines, cursor))) decl(lines, cursor);
    } else if (!isWhite(gchar(lines, cursor))) {
      findFirstBlank(lines, startPos);
    }
  }
  if (anchor) {
    // Do not get stuck on a single blank before a sentence.
    if (samePos(startPos, cursor))
      extendSentence(editor, startPos, count, include);
    else selectFrom(editor, startPos);
    return true;
  }
  // Include the line break after the sentence, if there is one.
  oap.inclusive = incl(lines, cursor) === -1;
  oap.start = startPos;
  oap.motionType = "char";
  return true;
}

const PAIRS: readonly (readonly [string, string])[] = [
  ["(", ")"],
  ["{", "}"],
  ["[", "]"],
  ["<", ">"],
];

/**
 * Neovim's `findmatchlimit` for a given bracket: the unmatched `(` before
 * `start` for `(`, the unmatched `)` after it for `)`. `forward` searches
 * forward for an opening bracket instead. Brackets after an odd number of
 * backslashes are skipped.
 *
 * With `smart` ('cpoptions' without `%`, Neovim's default) brackets inside
 * double quotes are skipped in lines with an even number of them, unless
 * the search starts inside quotes, and so are quoted characters like `'('`.
 * Without it ('cpoptions' `%`) quotes are not special.
 */
function findMatch(
  lines: Lines,
  start: Pos,
  bracket: string,
  forward = false,
  smart = false,
): Pos | null {
  let initc = bracket;
  let findc = "";
  let backwards = false;
  for (const [open, close] of PAIRS) {
    if (bracket === open) {
      findc = open;
      initc = close;
      backwards = true;
      break;
    }
    if (bracket === close) {
      findc = close;
      initc = open;
      backwards = false;
      break;
    }
  }
  if (forward) backwards = false;
  const pos = { ...start };
  let line = lines[pos.line] ?? "";
  let count = 0;
  let doQuotes = -1;
  let inquote = false;
  let startInQuotes: boolean | null = null;
  for (;;) {
    if (backwards) {
      if (pos.col === 0) {
        if (pos.line === 0) break;
        pos.line--;
        line = lines[pos.line] ?? "";
        pos.col = line.length;
        doQuotes = -1;
      } else {
        pos.col = prevCol(line, pos.col);
      }
    } else if (pos.col >= line.length) {
      if (pos.line === lines.length - 1) break;
      pos.line++;
      line = lines[pos.line] ?? "";
      pos.col = 0;
      doQuotes = -1;
    } else {
      pos.col = nextCol(line, pos.col);
    }

    if (!smart) {
      doQuotes = 0;
    } else if (doQuotes === -1) {
      // Count the quotes in the line, skipping \" and '"'.
      let atStart = doQuotes;
      doQuotes = 0;
      let i = 0;
      for (; i < line.length; i++) {
        if (i === pos.col + (backwards ? 1 : 0)) atStart = doQuotes & 1;
        if (
          line[i] === '"' &&
          (i === 0 || line[i - 1] !== "'" || line[i + 1] !== "'")
        ) {
          doQuotes++;
        }
        if (line[i] === "\\" && i + 1 < line.length) i++;
      }
      // 1 for an even number of quotes.
      doQuotes = (doQuotes & 1) === 0 ? 1 : 0;
      // With an odd number, a line ending in a backslash (this one or the
      // one before) still counts.
      if (!doQuotes) {
        inquote = false;
        if (line.endsWith("\\")) {
          doQuotes = 1;
          if (startInQuotes === null) {
            inquote = true;
            startInQuotes = true;
          } else if (backwards) {
            inquote = true;
          }
        }
        if (pos.line > 0 && (lines[pos.line - 1] ?? "").endsWith("\\")) {
          doQuotes = 1;
          if (startInQuotes === null) {
            inquote = atStart === 1;
            if (inquote) startInQuotes = true;
          } else if (!backwards) {
            inquote = true;
          }
        }
      }
    }
    if (startInQuotes === null) startInQuotes = false;

    const c = pos.col < line.length ? charAt(line, pos.col) : "";
    if (c === "") {
      // At the end of a line without a trailing backslash.
      if (pos.col === 0 || line[pos.col - 1] !== "\\") {
        inquote = false;
        startInQuotes = false;
      }
      continue;
    }
    if (c === '"') {
      // A quote after an odd number of backslashes does not count.
      if (doQuotes) {
        let col = pos.col - 1;
        while (col >= 0 && line[col] === "\\") col--;
        if (((pos.col - 1 - col) & 1) === 0) {
          inquote = !inquote;
          startInQuotes = false;
        }
      }
      continue;
    }
    if (c === "'" && smart) {
      // Skip a quoted character: 'x' or '\x'.
      if (backwards) {
        if (pos.col > 1) {
          if (line[pos.col - 2] === "'") {
            pos.col -= 2;
            continue;
          }
          if (line[pos.col - 2] === "\\" && pos.col > 2) {
            if (line[pos.col - 3] === "'") {
              pos.col -= 3;
              continue;
            }
          }
        }
      } else if (pos.col + 1 < line.length) {
        if (
          line[pos.col + 1] === "\\" &&
          pos.col + 2 < line.length &&
          line[pos.col + 3] === "'"
        ) {
          pos.col += 3;
          continue;
        }
        if (line[pos.col + 2] === "'") {
          pos.col += 2;
          continue;
        }
      }
    }
    if (c !== initc && c !== findc) continue;
    if (inquote && !startInQuotes) continue;
    let backslashes = 0;
    for (let col = pos.col; col > 0 && line[col - 1] === "\\"; col--)
      backslashes++;
    if (backslashes % 2 !== 0) continue;
    if (c === initc) count++;
    else if (count === 0) return pos;
    else count--;
  }
  return null;
}

/** `i(`, `a{`, `ib` and the like: Neovim's `current_block`. */
function currentBlock(
  editor: Editor,
  oap: OpArg,
  count: number,
  include: boolean,
  what: string,
  other: string,
): boolean {
  const lines = editor.lines;
  const cursor = editor.cursor;
  const oldPos = { ...cursor };
  const anchor = editor.visual.anchor;
  let oldStart: Pos = { ...cursor };
  let oldEnd: Pos = { ...cursor };
  if (!anchor || samePos(anchor, cursor)) {
    editor.setPcmark();
    if (what === "{") {
      // Ignore the indent.
      while (inIndentAt(lines, cursor, 1)) {
        if (inc(lines, cursor) !== 0) break;
      }
    }
    if (gchar(lines, cursor) === what) cursor.col++;
  } else if (isBefore(anchor, cursor)) {
    oldStart = { ...anchor };
    setPos(cursor, anchor);
  } else {
    oldEnd = { ...anchor };
  }

  let pos = findMatch(lines, cursor, what);
  let startPos: Pos | null = null;
  const forward = pos === null;
  while (count-- > 0) {
    pos = findMatch(lines, cursor, what, forward);
    if (!pos) break;
    setPos(cursor, pos);
    startPos = { ...pos };
  }
  // Neovim ignores quotes while finding the start, then puts 'cpoptions'
  // back to its default for the end.
  let endPos =
    pos && startPos ? findMatch(lines, cursor, other, false, true) : null;
  if (!endPos || !startPos) {
    setPos(cursor, oldPos);
    return false;
  }
  setPos(cursor, endPos);

  // Leave out the brackets for an inner block, and the indent before a
  // closing bracket on its own line.
  let sol = false;
  while (!include) {
    incl(lines, startPos);
    sol = cursor.col === 0;
    decl(lines, cursor);
    while (inIndentAt(lines, cursor, 1)) {
      sol = true;
      if (decl(lines, cursor) !== 0) break;
    }
    if (!anchor) break;
    // With nothing between the brackets there is nothing to select.
    if (samePos(startPos, endPos)) {
      setPos(cursor, oldPos);
      return false;
    }
    // A selection that already covers the block extends to the next one out.
    if (
      isBefore(startPos, oldStart) ||
      isBefore(oldEnd, cursor) ||
      samePos(startPos, cursor)
    )
      break;
    setPos(cursor, oldStart);
    decl(lines, cursor);
    pos = findMatch(lines, cursor, what, false, true);
    if (pos) setPos(cursor, pos);
    endPos = pos ? findMatch(lines, cursor, other, false, true) : null;
    if (!pos || !endPos) {
      setPos(cursor, oldPos);
      return false;
    }
    startPos = { ...pos };
    setPos(cursor, endPos);
  }
  if (anchor) {
    // Include the line break before a closing bracket on its own line.
    if (sol && gchar(lines, cursor) !== "") inc(lines, cursor);
    selectFrom(editor, startPos);
    return true;
  }
  oap.start = startPos;
  oap.motionType = "char";
  oap.inclusive = false;
  if (sol) {
    incl(lines, cursor);
  } else if (!isBefore(cursor, startPos)) {
    oap.inclusive = true;
  } else {
    // Nothing between the brackets: operate on no text.
    setPos(cursor, startPos);
  }
  return true;
}

/**
 * Neovim's `in_html_tag`: the cursor is on a start tag `<aaa>` (not `<aaa/>`),
 * or with `endTag` on an end tag `</aaa>`.
 */
function inHtmlTag(lines: Lines, cursor: Pos, endTag: boolean): boolean {
  const line = lines[cursor.line] ?? "";
  let p = cursor.col;
  while (p > 0) {
    if (line[p] === "<") break;
    p = prevCol(line, p);
    if (line[p] === ">") break;
  }
  if (line[p] !== "<") return false;
  const pos = { line: cursor.line, col: p };
  const next = line.charAt(nextCol(line, p));
  if (endTag) return next === "/";
  if (next === "/") return false;
  let lc = "";
  for (;;) {
    if (inc(lines, pos) < 0) return false;
    const c = (lines[pos.line] ?? "").charAt(pos.col);
    if (c === ">") break;
    lc = c;
  }
  return lc !== "/";
}

/** A buffer joined into one string, for multi-line regular expressions. */
class Joined {
  readonly text: string;
  private readonly starts: number[] = [];

  constructor(readonly lines: Lines) {
    let offset = 0;
    for (const line of lines) {
      this.starts.push(offset);
      offset += line.length + 1;
    }
    this.text = lines.join("\n");
  }

  offset(line: number, col: number): number {
    return (this.starts[line] ?? 0) + col;
  }

  lineEnd(line: number): number {
    return this.offset(line, (this.lines[line] ?? "").length);
  }

  /** The first match starting on `line` at or after `col`. */
  matchOnLine(
    re: RegExp,
    line: number,
    col: number,
  ): { col: number; group: number } | null {
    re.lastIndex = this.offset(line, col);
    const m = re.exec(this.text);
    if (!m || m.index > this.lineEnd(line)) return null;
    const group = m[1] !== undefined ? 1 : 2;
    return { col: m.index - this.offset(line, 0), group };
  }
}

/**
 * Neovim's `searchit` for one match of a two-group pattern, without
 * wrapping around the buffer: the match starting after `pos` (or before it,
 * backward). Returns its start and which group matched.
 */
function searchIt(
  joined: Joined,
  pos: Pos,
  forward: boolean,
  re: RegExp,
): { pos: Pos; group: number } | null {
  const lines = joined.lines;
  const startLine = lines[pos.line] ?? "";
  if (forward) {
    const extra =
      pos.col >= startLine.length ? 1 : nextCol(startLine, pos.col) - pos.col;
    for (let lnum = pos.line; lnum < lines.length; lnum++) {
      const text = lines[lnum] ?? "";
      let m = joined.matchOnLine(re, lnum, 0);
      if (!m) continue;
      if (lnum === pos.line) {
        while (m && m.col - (m.col >= text.length ? 1 : 0) < pos.col + extra) {
          const next: number =
            m.col < text.length ? nextCol(text, m.col) : m.col;
          m = next >= text.length ? null : joined.matchOnLine(re, lnum, next);
        }
        if (!m) continue;
      }
      return { pos: { line: lnum, col: m.col }, group: m.group };
    }
    return null;
  }
  for (let lnum = pos.col === 0 ? pos.line - 1 : pos.line; lnum >= 0; lnum--) {
    const text = lines[lnum] ?? "";
    let m = joined.matchOnLine(re, lnum, 0);
    let found: { col: number; group: number } | null = null;
    while (m && (lnum < pos.line || m.col < pos.col)) {
      found = m;
      const next: number = m.col < text.length ? nextCol(text, m.col) : m.col;
      m = next >= text.length ? null : joined.matchOnLine(re, lnum, next);
    }
    if (found)
      return { pos: { line: lnum, col: found.col }, group: found.group };
  }
  return null;
}

/**
 * Neovim's `do_searchpair` with no middle pattern: moves the cursor to the
 * `start` (backward) or `end` (forward) that pairs with the cursor
 * position, skipping nested pairs.
 */
function searchPair(
  lines: Lines,
  cursor: Pos,
  start: string,
  end: string,
  forward: boolean,
  ignoreCase: boolean,
): boolean {
  const joined = new Joined(lines);
  const re = new RegExp(`(${start})|(${end})`, `gmu${ignoreCase ? "i" : ""}`);
  let pos = { ...cursor };
  let firstPos: Pos | null = null;
  let foundPos: Pos | null = null;
  let nest = 1;
  for (;;) {
    const r = searchIt(joined, pos, forward, re);
    if (!r || (firstPos && samePos(r.pos, firstPos))) return false;
    pos = r.pos;
    firstPos ??= { ...pos };
    if (foundPos && samePos(pos, foundPos)) {
      if (forward) incl(lines, pos);
      else decl(lines, pos);
    }
    foundPos = { ...pos };
    // A start found going forward, or an end going backward, is nested.
    if ((r.group === 1) === forward) nest++;
    else nest--;
    if (nest === 0) {
      setPos(cursor, pos);
      return true;
    }
  }
}

const WORD = "[\\p{L}\\p{N}_]";
const TAG_START_BACKWARD =
  "<[^ \\t>/!\\n]+(?:[ \\t\\n][^>]*?[^/\\n]>|$|[ \\t\\n]?>)";
const TAG_END_BACKWARD = "</[^>\\n]*>";

function escapeRegExp(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
}

/** `it` and `at`: Neovim's `current_tagblock`. */
function currentTagblock(
  editor: Editor,
  oap: OpArg,
  countArg: number,
  include: boolean,
): boolean {
  const lines = editor.lines;
  const cursor = editor.cursor;
  let count = countArg;
  let isInclusive = true;
  let doInclude = include;
  const oldPos = { ...cursor };
  const anchor = editor.visual.anchor;
  let oldStart: Pos = { ...cursor };
  let oldEnd: Pos = { ...cursor };
  if (!anchor) decl(lines, oldEnd);

  if (!anchor || samePos(anchor, cursor)) {
    editor.setPcmark();
    // Ignore the indent. On a start tag, select its block; on an end tag,
    // start just before it.
    while (inIndentAt(lines, cursor, 1)) {
      if (inc(lines, cursor) !== 0) break;
    }
    if (inHtmlTag(lines, cursor, false)) {
      while (gchar(lines, cursor) !== ">") {
        if (inc(lines, cursor) < 0) break;
      }
    } else if (inHtmlTag(lines, cursor, true)) {
      while (gchar(lines, cursor) !== "<") {
        if (dec(lines, cursor) < 0) break;
      }
      dec(lines, cursor);
      oldEnd = { ...cursor };
    }
  } else if (isBefore(anchor, cursor)) {
    oldStart = { ...anchor };
    setPos(cursor, anchor);
  } else {
    oldEnd = { ...anchor };
  }

  let startPos: Pos;
  let endPos: Pos;
  for (;;) {
    // Search back for an unclosed start tag.
    for (let n = 0; n < count; n++) {
      if (
        !searchPair(
          lines,
          cursor,
          TAG_START_BACKWARD,
          TAG_END_BACKWARD,
          false,
          false,
        )
      ) {
        setPos(cursor, oldPos);
        return false;
      }
    }
    startPos = { ...cursor };
    // Then for its end tag.
    inc(lines, cursor);
    const text = lines[cursor.line] ?? "";
    let cp = cursor.col;
    while (cp < text.length && text[cp] !== ">" && !isWhite(text.charAt(cp)))
      cp = nextCol(text, cp);
    const name = escapeRegExp(text.slice(cursor.col, cp));
    if (name === "") {
      setPos(cursor, oldPos);
      return false;
    }
    const found = searchPair(
      lines,
      cursor,
      `<${name}(?<=${WORD})(?!${WORD})(?:[ \\t\\n][^>]*?[^/]>|[ \\t\\n]?>)`,
      `</${name}>`,
      true,
      true,
    );
    if (!found || isBefore(cursor, oldEnd)) {
      // No end tag, or one before where we started: an unclosed tag such as
      // HTML's `<br>`. Try the start tag before it.
      count = 1;
      setPos(cursor, startPos);
      continue;
    }

    if (doInclude) {
      // Up to the `>`.
      while (gchar(lines, cursor) !== ">") {
        if (inc(lines, cursor) < 0) break;
      }
      endPos = { ...cursor };
      break;
    }
    if (gchar(lines, cursor) === "<") {
      // Leave out the end tag. One at the start of a line makes the region
      // exclusive, so the line break before it is included.
      if (cursor.col === 0 && !anchor) isInclusive = false;
      else dec(lines, cursor);
    }
    endPos = { ...cursor };
    // Leave out the start tag, skipping a `>` in quotes.
    let inQuotes = false;
    setPos(cursor, startPos);
    while (inc(lines, cursor) >= 0) {
      const c = gchar(lines, cursor);
      if (c === ">" && !inQuotes) {
        inc(lines, cursor);
        startPos = { ...cursor };
        break;
      } else if (c === '"' || c === "'") {
        inQuotes = !inQuotes;
      }
    }
    setPos(cursor, endPos);
    // A selection that already is this text takes the tags too.
    if (!anchor || !samePos(startPos, oldStart) || !samePos(endPos, oldEnd))
      break;
    doInclude = true;
    setPos(cursor, oldStart);
    count = countArg;
  }
  if (anchor) {
    // Without text between the tags, select the character after them.
    if (isBefore(endPos, startPos)) setPos(cursor, startPos);
    selectFrom(editor, startPos);
    return true;
  }
  oap.start = startPos;
  oap.motionType = "char";
  if (isBefore(endPos, startPos)) {
    // No text between the tags: operate on an empty region.
    setPos(cursor, startPos);
    oap.inclusive = false;
  } else {
    oap.inclusive = isInclusive;
  }
  return true;
}

/** Neovim's `linewhite`: the line is empty or only blanks. */
function lineWhite(lines: Lines, line: number): boolean {
  return /^[ \t]*$/.test(lines[line] ?? "");
}

/**
 * The part of Neovim's `current_par` that extends a selection by `count`
 * paragraphs or runs of blank lines, or both with `include`.
 */
function extendParagraph(
  editor: Editor,
  count: number,
  include: boolean,
): boolean {
  const lines = editor.lines;
  const last = lines.length - 1;
  const white = (line: number): boolean => lineWhite(lines, line);
  let line = editor.cursor.line;
  const dir = line < (editor.visual.anchor?.line ?? line) ? -1 : 1;
  const edge = dir === -1 ? 0 : last;
  let ok = true;
  for (let i = 0; i < count; i++) {
    if (line === edge) {
      ok = false;
      break;
    }
    let previousWhite: boolean | null = null;
    for (let t = 0; t < 2; t++) {
      line += dir;
      const isWhiteLine = white(line);
      if (previousWhite === isWhiteLine) {
        line -= dir;
        break;
      }
      while (
        line !== edge &&
        isWhiteLine === white(line + dir) &&
        (isWhiteLine || !startPS(lines, line + (dir > 0 ? 1 : 0), ""))
      )
        line += dir;
      if (!include || line === edge) break;
      previousWhite = isWhiteLine;
    }
  }
  editor.cursor.line = line;
  editor.cursor.col = 0;
  return ok;
}

/** `ip` and `ap`: Neovim's `current_par`. */
function currentPar(
  editor: Editor,
  oap: OpArg,
  count: number,
  include: boolean,
): boolean {
  const lines = editor.lines;
  const last = lines.length - 1;
  const white = (line: number): boolean => lineWhite(lines, line);
  let start = editor.cursor.line;
  const anchor = editor.visual.anchor;
  if (anchor && start !== anchor.line)
    return extendParagraph(editor, count, include);

  // Back to the start of the paragraph or of the blank lines.
  const whiteInFront = white(start);
  while (start > 0) {
    if (whiteInFront) {
      if (!white(start - 1)) break;
    } else if (white(start - 1) || startPS(lines, start, "")) {
      break;
    }
    start--;
  }

  // Past the end of any blank lines.
  let end = start;
  while (end <= last && white(end)) end++;
  end--;

  let i = count;
  if (!include && whiteInFront) i--;
  let doWhite = false;
  while (i--) {
    if (end === last) return false;
    if (!include) doWhite = white(end + 1);
    if (include || !doWhite) {
      end++;
      while (end < last && !white(end + 1) && !startPS(lines, end + 1, ""))
        end++;
    }
    if (i === 0 && whiteInFront && include) break;
    if (include || doWhite) {
      while (end < last && white(end + 1)) end++;
    }
  }

  // Without blank lines after it, `ap` takes the ones before it.
  if (!whiteInFront && !white(end) && include) {
    while (start > 0 && white(start - 1)) start--;
  }
  if (anchor) {
    // Do not get stuck on a single line.
    if (editor.mode === "visual-line" && start === editor.cursor.line)
      return extendParagraph(editor, count, include);
    selectFrom(
      editor,
      anchor.line === start ? anchor : { line: start, col: 0 },
      "visual-line",
    );
  }
  oap.start = { line: start, col: 0 };
  oap.motionType = "line";
  editor.cursor.line = end;
  editor.cursor.col = 0;
  return true;
}

/**
 * Neovim's `find_next_quote`: the next `quote` from `col`, skipping one
 * escaped by a backslash when `escape` is set, or -1.
 */
function findNextQuote(
  line: string,
  col: number,
  quote: string,
  escape: boolean,
): number {
  for (;;) {
    const c = line.charAt(col);
    if (c === "") return -1;
    if (escape && c === "\\") {
      col++;
      if (col >= line.length) return -1;
    } else if (c === quote) {
      break;
    }
    col = nextCol(line, col);
  }
  return col;
}

/**
 * Neovim's `find_prev_quote`: the previous `quote` before `col`, or 0 when
 * there is none.
 */
function findPrevQuote(
  line: string,
  col: number,
  quote: string,
  escape: boolean,
): number {
  while (col > 0) {
    col = prevCol(line, col);
    let n = 0;
    if (escape) {
      while (col - n > 0 && line[col - n - 1] === "\\") n++;
    }
    if (n % 2 !== 0) col -= n;
    else if (line[col] === quote) break;
  }
  return col;
}

/** The columns of the string `col` is in or on a quote of, if any. */
function stringAround(
  line: string,
  col: number,
  quote: string,
): { start: number; end: number } | null {
  let start = 0;
  for (;;) {
    start = findNextQuote(line, start, quote, false);
    if (start < 0 || start > col) return null;
    const end = findNextQuote(line, start + 1, quote, true);
    if (end < 0) return null;
    if (col <= end) return { start, end };
    start = end + 1;
  }
}

/** The quotes a quote object works on, from the cursor at `col`. */
function findString(
  line: string,
  col: number,
  quote: string,
): { start: number; end: number } | null {
  // On a quote: search from the start of the line to find out whether it
  // opens or closes a string.
  if (line[col] === quote) return stringAround(line, col, quote);
  let start = findPrevQuote(line, col, quote, true);
  if (line[start] !== quote) {
    // No quote before the cursor: use the next string after it.
    start = findNextQuote(line, start, quote, false);
    if (start < 0) return null;
  }
  const end = findNextQuote(line, start + 1, quote, true);
  return end < 0 ? null : { start, end };
}

/**
 * The quotes a quote object extends a selection to. `forward` is set when
 * the cursor is at the end of the selection.
 */
function findNextString(
  line: string,
  col: number,
  quote: string,
  forward: boolean,
): { start: number; end: number } | null {
  if (line[col] !== quote) {
    // The selection may end between two strings.
    const at = forward
      ? findNextQuote(line, col, quote, false)
      : findPrevQuote(line, col, quote, false);
    return stringAround(line, at, quote);
  }
  if (forward) {
    // On a closing quote, presumably: go on to the next string.
    const start = findNextQuote(line, col + 1, quote, false);
    if (start < 0) return null;
    const end = findNextQuote(line, start + 1, quote, true);
    // It was an opening quote after all.
    return end < 0 ? { start: col, end: start } : { start, end };
  }
  const end = findPrevQuote(line, col, quote, false);
  if (line[end] !== quote) return null;
  const start = findPrevQuote(line, end, quote, true);
  return line[start] === quote ? { start, end } : { start: end, end: col };
}

/** `i"`, `a'`, `` i` `` and the like: Neovim's `current_quote`. */
function currentQuote(
  editor: Editor,
  oap: OpArg,
  count: number,
  include: boolean,
  quote: string,
): boolean {
  const line = editor.text;
  const cursor = editor.cursor;
  const visual = editor.visual;
  const anchor = visual.anchor;
  if (anchor && anchor.line !== cursor.line) return false;
  const empty = !anchor || anchor.col === cursor.col;
  const forward = anchor !== null && anchor.col < cursor.col;

  // Whether the selection is exactly the text inside quotes, and whether it
  // has a quote in it.
  let insideQuotes = false;
  let selectedQuote = false;
  if (anchor && !empty) {
    const from = Math.min(anchor.col, cursor.col);
    const to = Math.max(anchor.col, cursor.col);
    insideQuotes =
      from > 0 &&
      line[from - 1] === quote &&
      to < line.length &&
      line[to + 1] === quote;
    selectedQuote = line.slice(from, to + 1).includes(quote);
  }

  const found = empty
    ? findString(line, cursor.col, quote)
    : findNextString(line, cursor.col, quote, forward);
  if (!found) return false;
  let { start, end } = found;

  if (include) {
    // The white space after the closing quote, or else before the opening.
    if (isWhite(line.charAt(end + 1))) {
      while (isWhite(line.charAt(end + 1))) end++;
    } else {
      while (start > 0 && isWhite(line.charAt(start - 1))) start--;
    }
  }
  // Repeating `i"`, or a count, takes the quotes too.
  if (!include && count < 2 && (empty || !insideQuotes)) start++;

  if (anchor) {
    const beforeString =
      line[anchor.col] !== quote &&
      (anchor.col === 0 || line[anchor.col - 1] !== quote);
    if (empty || (forward && !selectedQuote && (insideQuotes || beforeString)))
      visual.anchor = { line: cursor.line, col: start };
  } else {
    oap.start = { line: cursor.line, col: start };
    oap.motionType = "char";
  }

  cursor.col = end;
  const takesQuote = include || count > 1 || (!empty && insideQuotes);
  oap.inclusive = takesQuote && inc(editor.lines, cursor) === 2;
  if (anchor) {
    if (empty || forward) {
      dec(editor.lines, cursor);
    } else {
      const outside =
        !selectedQuote &&
        line[anchor.col] !== quote &&
        (anchor.col >= line.length || line[anchor.col + 1] !== quote);
      if (insideQuotes || outside) {
        dec(editor.lines, cursor);
        visual.anchor = { ...cursor };
      }
      cursor.col = start;
    }
    if (editor.mode === "visual-line") editor.mode = "visual";
  }
  return true;
}

/** The characters that name a text object after `i` or `a`. */
export const TEXT_OBJECTS = "wWsp()b{}B[]<>t\"'`";

/**
 * Neovim's `nv_object`: selects the text object `kind` (`w`, `(`, `t`, ...)
 * for the operator in `oap`, or in Visual mode. Returns false when there is
 * none (a beep).
 */
export function selectObject(
  editor: Editor,
  oap: OpArg,
  include: boolean,
  kind: string,
  count: number,
): boolean {
  let ok: boolean;
  switch (kind) {
    case "w":
    case "W":
      ok = currentWord(editor, oap, count, include, kind === "W");
      break;
    case "b":
    case "(":
    case ")":
      ok = currentBlock(editor, oap, count, include, "(", ")");
      break;
    case "B":
    case "{":
    case "}":
      ok = currentBlock(editor, oap, count, include, "{", "}");
      break;
    case "[":
    case "]":
      ok = currentBlock(editor, oap, count, include, "[", "]");
      break;
    case "<":
    case ">":
      ok = currentBlock(editor, oap, count, include, "<", ">");
      break;
    case "t":
      // The end of a tag block is never moved back over a line break.
      oap.noAdjOpEnd = true;
      ok = currentTagblock(editor, oap, count, include);
      break;
    case "p":
      ok = currentPar(editor, oap, count, include);
      break;
    case "s":
      ok = currentSent(editor, oap, count, include);
      break;
    case '"':
    case "'":
    case "`":
      ok = currentQuote(editor, oap, count, include, kind);
      break;
    default:
      ok = false;
  }
  // Neovim's `adjust_cursor_col`.
  const cursor = editor.cursor;
  if (!editor.visual.anchor && cursor.col > 0 && editor.gchar() === "")
    cursor.col = prevCol(editor.text, cursor.col);
  editor.setCurswant = true;
  return ok;
}
