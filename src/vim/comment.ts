/**
 * Neovim's built-in commenting (`runtime/lua/vim/_comment.lua`): the `gc`
 * operator, `gcc` and the `gc` text object, which Neovim maps by default.
 * The Lua patterns are matched here by hand, with the same backtracking
 * order, so lines that only nearly look commented come out the same.
 */
import type { Editor } from "./editor";
import { decl, isBefore } from "./motions";
import type { OpArg } from "./operators";
import { byteLength, colForByte } from "./text";

/** The text before and after `%s` in 'commentstring'. */
interface CommentParts {
  readonly left: string;
  readonly right: string;
}

/** Lua's `%s`: the ASCII whitespace characters. */
const LUA_SPACE = /[ \t\n\v\f\r]/;

function isSpace(ch: string | undefined): boolean {
  return ch !== undefined && LUA_SPACE.test(ch);
}

/** `vim.trim`: without whitespace at either end. */
function trim(text: string): string {
  return text.replace(/^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g, "");
}

/** How many whitespace characters `text` starts with. */
function leadingSpace(text: string): number {
  let n = 0;
  while (isSpace(text[n])) n++;
  return n;
}

/** True when `text` from `from` on is whitespace only. */
function blankFrom(text: string, from: number): boolean {
  for (let i = from; i < text.length; i++) if (!isSpace(text[i])) return false;
  return true;
}

/** `is_blank`. */
function isBlank(text: string): boolean {
  return blankFrom(text, 0);
}

/**
 * `get_comment_parts`. An empty 'commentstring' gives empty parts, as
 * Neovim's warning leaves them; one without `%s` is an error.
 */
function commentParts(commentstring: string): CommentParts | null {
  if (commentstring === "") return { left: "", right: "" };
  const at = commentstring.indexOf("%s");
  if (at < 0) return null;
  return {
    left: commentstring.slice(0, at),
    right: commentstring.slice(at + 2),
  };
}

/**
 * Matches `^(%s*)<left>(.*)<right>(%s-)$`, trying the longest indent and
 * the longest middle first, as Lua does. Returns the three captures.
 */
function matchComment(
  line: string,
  left: string,
  right: string,
): { indent: string; middle: string; trail: string } | null {
  for (let indent = leadingSpace(line); indent >= 0; indent--) {
    if (!line.startsWith(left, indent)) continue;
    const from = indent + left.length;
    for (let end = line.length; end >= from; end--) {
      const after = end + right.length;
      if (line.startsWith(right, end) && blankFrom(line, after))
        return {
          indent: line.slice(0, indent),
          middle: line.slice(from, end),
          trail: line.slice(after),
        };
    }
  }
  return null;
}

/** `make_comment_check`: the line is a comment, ignoring the parts' spaces. */
function isCommented(line: string, parts: CommentParts): boolean {
  return matchComment(line, trim(parts.left), trim(parts.right)) !== null;
}

/** `make_comment_function`: comments `line` after `indent`. */
function commentLine(
  line: string,
  parts: CommentParts,
  indent: string,
): string {
  if (isBlank(line)) return indent + trim(parts.left) + trim(parts.right);
  return indent + parts.left + line.slice(indent.length) + parts.right;
}

/** `make_uncomment_function`: the exact parts first, then trimmed ones. */
function uncommentLine(line: string, parts: CommentParts): string {
  const found =
    matchComment(line, parts.left, parts.right) ??
    matchComment(line, trim(parts.left), trim(parts.right));
  if (!found) return line;
  // No trailing whitespace on a line that was an empty comment.
  if (isBlank(found.middle)) return found.middle;
  return found.indent + found.middle + found.trail;
}

/**
 * `toggle_lines`: comments lines `first` to `last`, or uncomments them when
 * every non-blank one is already a comment. The lines are set even when
 * nothing changes, which still makes an undo step. Returns false when
 * 'commentstring' has no `%s`.
 */
function toggleLines(editor: Editor, first: number, last: number): boolean {
  const parts = commentParts(editor.options.commentstring);
  if (!parts) return false;
  const lines = editor.lines.slice(first, last + 1);
  // `get_lines_info`: the smallest indent and whether all are comments,
  // both ignoring blank lines.
  let indent: string | null = null;
  let commented = true;
  for (const line of lines) {
    const width = leadingSpace(line);
    if (width === line.length) continue;
    if (indent === null || width < indent.length) indent = line.slice(0, width);
    if (commented) commented = isCommented(line, parts);
  }
  const toggled = lines.map((line) =>
    commented
      ? uncommentLine(line, parts)
      : commentLine(line, parts, indent ?? ""),
  );
  // `nvim_buf_set_lines` under 'lockmarks': one undo entry for the lines,
  // marks left alone, but the previous context marks on them deleted.
  editor.uSave(first, last + 2);
  // The cursor keeps its byte column, on whatever character is there now.
  const cursor = editor.cursor;
  const byte = byteLength(editor.text.slice(0, cursor.col));
  toggled.forEach((text, i) => editor.setText(text, first + i));
  cursor.col = colForByte(editor.text, byte);
  const { jumps } = editor;
  const kept = (pos: typeof jumps.pcmark) =>
    pos !== null && pos.line >= first && pos.line <= last ? null : pos;
  editor.jumps = {
    ...jumps,
    pcmark: kept(jumps.pcmark),
    prevPcmark: kept(jumps.prevPcmark),
  };
  editor.checkCursor();
  return true;
}

/**
 * The `gc` operator: 'operatorfunc' gets `'[` and `']` from the region,
 * with an exclusive end moved back one character (Neovim's `op_function`),
 * and toggles the lines between them unless `'[` ends up after `']`.
 */
export function opComment(editor: Editor, oap: OpArg): boolean {
  const start = { ...oap.start };
  const end = { ...oap.end };
  if (oap.motionType !== "line" && !oap.inclusive) decl(editor.lines, end);
  if (isBefore(end, start)) return true;
  return toggleLines(editor, start.line, end.line);
}

/**
 * The `gc` text object: the commented lines around the cursor, from the
 * first to the last, or null when the cursor line is not a comment.
 */
export function commentBlock(
  editor: Editor,
): { first: number; last: number } | null {
  const parts = commentParts(editor.options.commentstring);
  if (!parts) return null;
  const at = editor.cursor.line;
  const commented = (line: number): boolean =>
    isCommented(editor.lines[line] ?? "", parts);
  if (!commented(at)) return null;
  let first = at;
  while (first > 0 && commented(first - 1)) first--;
  let last = at;
  while (last < editor.lineCount - 1 && commented(last + 1)) last++;
  return { first, last };
}
