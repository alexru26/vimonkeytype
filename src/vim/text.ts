/**
 * Character-level helpers that mirror how Neovim sees a line of text.
 *
 * Columns are JavaScript string indices (UTF-16 code units). Neovim works in
 * bytes, but every position the engine produces is the start of a character,
 * so the two map one to one.
 *
 * A "character" is a grapheme cluster, matching Neovim 0.10+ where a base
 * character and its composing characters move as one.
 */

/** Stands for "the end of the line" in a desired column, like Neovim's MAXCOL. */
export const MAXCOL = Number.MAX_SAFE_INTEGER;

/** Printable ASCII only: every character is one index and one cell wide. */
const ASCII = /^[\x20-\x7e]*$/;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const boundaryCache = new Map<string, readonly number[] | null>();
const BOUNDARY_CACHE_LIMIT = 4096;

/**
 * Start indices of every character in `line`, followed by `line.length`, or
 * null when the line is printable ASCII and every index starts a character.
 * Cached, since motions and insert mode ask about the same line many times.
 */
function boundaries(line: string): readonly number[] | null {
  // Loops over one line ask again and again: answer those without hashing.
  if (line === lastLine) return lastStarts;
  let starts = boundaryCache.get(line);
  if (starts === undefined) {
    starts = ASCII.test(line) ? null : segment(line);
    if (boundaryCache.size >= BOUNDARY_CACHE_LIMIT) boundaryCache.clear();
    boundaryCache.set(line, starts);
  }
  lastLine = line;
  lastStarts = starts;
  return starts;
}

let lastLine = "";
let lastStarts: readonly number[] | null = null;

const isAscii = (code: number): boolean => code < 0x80;

/**
 * Character starts of a line with some non-ASCII text. Grapheme rules never
 * join two ASCII characters except CR LF, so only the stretches around
 * non-ASCII text go through the (slow) segmenter.
 */
function segment(line: string): number[] {
  const starts: number[] = [];
  const n = line.length;
  let i = 0;
  while (i < n) {
    const code = line.charCodeAt(i);
    if (isAscii(code)) {
      if (code === 13 && line.charCodeAt(i + 1) === 10) {
        starts.push(i);
        i += 2;
        continue;
      }
      // An ASCII character followed by a combining mark is part of a cluster.
      if (i + 1 >= n || isAscii(line.charCodeAt(i + 1))) {
        starts.push(i);
        i++;
        continue;
      }
    }
    // The stretch from here to the first ASCII character not followed by
    // non-ASCII text, plus that character for context.
    let end = i + 1;
    while (
      end < n &&
      !(
        isAscii(line.charCodeAt(end)) &&
        (end + 1 >= n || isAscii(line.charCodeAt(end + 1)))
      )
    ) {
      end++;
    }
    let next = end;
    for (const { index, segment: text } of segmenter.segment(
      line.slice(i, Math.min(n, end + 1)),
    )) {
      if (i + index >= end) break;
      starts.push(i + index);
      next = i + index + text.length;
    }
    i = Math.max(next, end);
  }
  starts.push(n);
  return starts;
}

/** Index in `starts` of the first start greater than `col`. */
function firstAfter(starts: readonly number[], col: number): number {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((starts[mid] ?? 0) > col) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Index just after the character that starts at `col`. */
export function nextCol(line: string, col: number): number {
  if (col >= line.length) return line.length;
  const starts = boundaries(line);
  if (starts === null) return col + 1;
  return starts[firstAfter(starts, col)] ?? line.length;
}

/** Start of the character before `col`, or 0. */
export function prevCol(line: string, col: number): number {
  if (col <= 0) return 0;
  const starts = boundaries(line);
  if (starts === null) return Math.min(col, line.length) - 1;
  // The last start below `col`.
  return starts[firstAfter(starts, col - 1) - 1] ?? 0;
}

/** Start of the character that contains `col`. */
export function charStart(line: string, col: number): number {
  if (col <= 0) return 0;
  if (col >= line.length) return line.length;
  return prevCol(line, col + 1);
}

/** The character at `col`, or "" on the end of the line (Neovim's NUL). */
export function charAt(line: string, col: number): string {
  if (col >= line.length) return "";
  return line.slice(col, nextCol(line, col));
}

/** Start of the last character, or 0 for an empty line. */
export function lastCol(line: string): number {
  return prevCol(line, line.length);
}

/** UTF-8 length of `text`: Neovim's byte count for a column. */
export function byteLength(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * The column of the character that UTF-8 byte `byte` of `line` is part of, or
 * the end of the line when it is shorter.
 */
export function colForByte(line: string, byte: number): number {
  let col = 0;
  let bytes = 0;
  for (const ch of line) {
    bytes += byteLength(ch);
    if (bytes > byte) return charStart(line, col);
    col += ch.length;
  }
  return line.length;
}

/** True for a space or a tab (Neovim's `ascii_iswhite`). */
export function isWhite(ch: string): boolean {
  return ch === " " || ch === "\t";
}

/** True for the characters C's `isspace` accepts (Neovim's `ascii_isspace`). */
export function isSpace(ch: string): boolean {
  return ch === " " || (ch.length === 1 && ch >= "\t" && ch <= "\r");
}

/** Word characters for the default `iskeyword` (`@,48-57,_,192-255`). */
function isKeywordLatin1(cp: number): boolean {
  return (
    (cp >= 0x30 && cp <= 0x39) ||
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a) ||
    cp === 0x5f ||
    (cp >= 0xc0 && cp <= 0xff) ||
    // `@` in iskeyword means a letter with case, which adds the micro sign.
    cp === 0xb5
  );
}

/** Sorted, non-overlapping class intervals from Neovim's `utf_class_tab`. */
const CLASS_TABLE: readonly (readonly [number, number, number])[] = [
  [0x037e, 0x037e, 1],
  [0x0387, 0x0387, 1],
  [0x055a, 0x055f, 1],
  [0x0589, 0x0589, 1],
  [0x05be, 0x05be, 1],
  [0x05c0, 0x05c0, 1],
  [0x05c3, 0x05c3, 1],
  [0x05f3, 0x05f4, 1],
  [0x060c, 0x060c, 1],
  [0x061b, 0x061b, 1],
  [0x061f, 0x061f, 1],
  [0x066a, 0x066d, 1],
  [0x06d4, 0x06d4, 1],
  [0x0700, 0x070d, 1],
  [0x0964, 0x0965, 1],
  [0x0970, 0x0970, 1],
  [0x0df4, 0x0df4, 1],
  [0x0e4f, 0x0e4f, 1],
  [0x0e5a, 0x0e5b, 1],
  [0x0f04, 0x0f12, 1],
  [0x0f3a, 0x0f3d, 1],
  [0x0f85, 0x0f85, 1],
  [0x104a, 0x104f, 1],
  [0x10fb, 0x10fb, 1],
  [0x1361, 0x1368, 1],
  [0x166d, 0x166e, 1],
  [0x1680, 0x1680, 0],
  [0x169b, 0x169c, 1],
  [0x16eb, 0x16ed, 1],
  [0x1735, 0x1736, 1],
  [0x17d4, 0x17dc, 1],
  [0x1800, 0x180a, 1],
  [0x2000, 0x200b, 0],
  [0x200c, 0x2027, 1],
  [0x2028, 0x2029, 0],
  [0x202a, 0x202e, 1],
  [0x202f, 0x202f, 0],
  [0x2030, 0x205e, 1],
  [0x205f, 0x205f, 0],
  [0x2060, 0x206f, 1],
  [0x2070, 0x207f, 0x2070],
  [0x2080, 0x2094, 0x2080],
  [0x20a0, 0x27ff, 1],
  [0x2800, 0x28ff, 0x2800],
  [0x2900, 0x2998, 1],
  [0x29d8, 0x29db, 1],
  [0x29fc, 0x29fd, 1],
  [0x2e00, 0x2e7f, 1],
  [0x3000, 0x3000, 0],
  [0x3001, 0x3020, 1],
  [0x3030, 0x3030, 1],
  [0x303d, 0x303d, 1],
  [0x3040, 0x309f, 0x3040],
  [0x30a0, 0x30ff, 0x30a0],
  [0x3300, 0x9fff, 0x4e00],
  [0xac00, 0xd7a3, 0xac00],
  [0xf900, 0xfaff, 0x4e00],
  [0xfd3e, 0xfd3f, 1],
  [0xfe30, 0xfe6b, 1],
  [0xff00, 0xff0f, 1],
  [0xff1a, 0xff20, 1],
  [0xff3b, 0xff40, 1],
  [0xff5b, 0xff65, 1],
  [0x1d000, 0x1d24f, 1],
  [0x1d400, 0x1d7ff, 1],
  [0x1f000, 0x1f2ff, 1],
  [0x1f300, 0x1f9ff, 1],
  [0x20000, 0x2a6df, 0x4e00],
  [0x2a700, 0x2b73f, 0x4e00],
  [0x2b740, 0x2b81f, 0x4e00],
  [0x2f800, 0x2fa1f, 0x4e00],
];

const EMOJI_LIKE = /^[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

/**
 * Character class used by word motions (Neovim's `utf_class`): 0 for blanks,
 * 1 for punctuation, 2 for keyword characters, and other values for scripts
 * that form their own words (emoji, CJK, ...).
 */
export function charClass(ch: string): number {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return 0;
  if (cp < 0x100) {
    if (cp === 0x20 || cp === 0x09 || cp === 0x00 || cp === 0xa0) return 0;
    return isKeywordLatin1(cp) ? 2 : 1;
  }
  if (EMOJI_LIKE.test(ch)) return 3;
  let lo = 0;
  let hi = CLASS_TABLE.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const entry = CLASS_TABLE[mid];
    if (!entry) break;
    const [first, last, cls] = entry;
    if (last < cp) lo = mid + 1;
    else if (first > cp) hi = mid - 1;
    else return cls;
  }
  return 2;
}

/** Neovim's `vim_iswordc` for the default `iskeyword`. */
export function isWordChar(ch: string): boolean {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return false;
  if (cp < 0x100) return isKeywordLatin1(cp);
  return charClass(ch) >= 2;
}

const WIDE_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x231a, 0x231b],
  [0x2329, 0x232a],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xa960, 0xa97f],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1b000, 0x1b2ff],
  [0x1f200, 0x1f2ff],
  [0x20000, 0x2fffd],
  [0x30000, 0x3fffd],
];

const EMOJI_PRESENTATION = /^\p{Emoji_Presentation}/u;

/** Display cells of the character `ch` when it is not a tab. */
function cells(ch: string): number {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return 0;
  if (cp < 0x20 || cp === 0x7f) return 2; // shown as ^X
  if (cp < 0x80) return 1;
  if (cp >= 0x80 && cp < 0xa0) return 4; // shown as <xx>
  for (const [first, last] of WIDE_RANGES) {
    if (cp >= first && cp <= last) return 2;
  }
  if (EMOJI_PRESENTATION.test(ch)) return 2;
  if (cp >= 0x1f000 && EMOJI_LIKE.test(ch)) return 2;
  return 1;
}

/** Width of the character between `start` and `end`, without slicing ASCII. */
function widthAt(
  line: string,
  start: number,
  end: number,
  vcol: number,
  tabstop: number,
): number {
  if (end === start + 1) {
    const code = line.charCodeAt(start);
    if (code >= 0x20 && code < 0x7f) return 1;
  }
  return charWidth(line.slice(start, end), vcol, tabstop);
}

/** Display width of `ch` when it starts at virtual column `vcol`. */
export function charWidth(ch: string, vcol: number, tabstop: number): number {
  if (ch === "\t") return tabstop - (vcol % tabstop);
  return cells(ch);
}

/** Virtual columns the character at `col` covers: [start, end] inclusive. */
export function vcolSpan(
  line: string,
  col: number,
  tabstop: number,
): { start: number; end: number } {
  const starts = boundaries(line);
  if (starts === null) {
    const start = Math.min(col, line.length);
    return { start, end: start };
  }
  let vcol = 0;
  let k = 0;
  for (; k < starts.length - 1 && (starts[k] ?? 0) < col; k++) {
    vcol += widthAt(line, starts[k] ?? 0, starts[k + 1] ?? 0, vcol, tabstop);
  }
  const ch = charAt(line, col);
  const width = ch === "" ? 1 : charWidth(ch, vcol, tabstop);
  return { start: vcol, end: vcol + width - 1 };
}

/** Total display width of `line`. */
export function lineWidth(line: string, tabstop: number): number {
  return vcolSpan(line, line.length, tabstop).start;
}

/**
 * The cursor's virtual column, as Neovim stores it in `w_curswant`. In normal
 * mode the cursor sits on the last cell of a tab, elsewhere on the first.
 */
export function cursorVcol(
  line: string,
  col: number,
  tabstop: number,
  insert: boolean,
): number {
  const span = vcolSpan(line, col, tabstop);
  return !insert && charAt(line, col) === "\t" ? span.end : span.start;
}

/**
 * The column whose character covers virtual column `wcol` (Neovim's
 * `coladvance`). Past the end it is the last character, or the end of the line
 * when `oneMore` (insert mode).
 */
export function colForVcol(
  line: string,
  wcol: number,
  tabstop: number,
  oneMore: boolean,
): number {
  if (wcol >= MAXCOL) return oneMore ? line.length : lastCol(line);
  const starts = boundaries(line);
  if (starts === null) {
    if (wcol < line.length) return Math.max(wcol, 0);
    return oneMore ? line.length : Math.max(line.length - 1, 0);
  }
  let vcol = 0;
  let k = 0;
  let prev = -1;
  while (vcol <= wcol && k < starts.length - 1) {
    vcol += widthAt(line, starts[k] ?? 0, starts[k + 1] ?? 0, vcol, tabstop);
    prev = starts[k] ?? 0;
    k++;
  }
  if (vcol > wcol || !oneMore) return Math.max(prev, 0);
  return starts[k] ?? line.length;
}

/** Display width of the leading whitespace (Neovim's `indent_size_ts`). */
export function indentWidth(line: string, tabstop: number): number {
  let vcol = 0;
  for (const ch of line) {
    if (ch === " ") vcol += 1;
    else if (ch === "\t") vcol += tabstop - (vcol % tabstop);
    else break;
  }
  return vcol;
}

/** Number of leading spaces and tabs. */
export function indentLength(line: string): number {
  let i = 0;
  while (i < line.length && isWhite(line.charAt(i))) i++;
  return i;
}

/**
 * Whitespace of display width `width`, built the way Neovim's `set_indent`
 * does: spaces only with 'expandtab', otherwise as many tabs as fit and then
 * spaces.
 */
export function makeIndent(
  width: number,
  tabstop: number,
  expandtab: boolean,
): string {
  if (expandtab) return " ".repeat(width);
  return "\t".repeat(Math.floor(width / tabstop)) + " ".repeat(width % tabstop);
}
