/**
 * `:s`, `:&` and `:~`, ported from Neovim's `ex_cmds.c` (`do_sub`,
 * `sub_parse_flags`, `skip_substitute`, `do_sub_msg`) and `regexp.c`
 * (`regtilde`, `vim_regsub_both`).
 *
 * Patterns match within one line (see `regex.ts`), so a substitution never
 * joins lines, though a replacement can break them with `\r`. Expressions
 * (`\=`) and confirming each match (the `c` flag) are refused with a message.
 */
import { MAXCOL, type Editor } from "./editor";
import { execRegex, type RegexMatch } from "./regex";
import { searchRegcomp, skipRegexp, type PatternSlot } from "./search";
import type { Position, SubstituteFlags } from "./state";
import { isWhite, nextCol } from "./text";

/** Neovim's 'report' option: how many changes are not worth a message. */
const REPORT = 2;

/** What was typed after `:s`, split at its delimiter. */
interface Pieces {
  /** The pattern, "" for a kept one. */
  readonly pattern: string;
  /** The kept pattern an empty one stands for. */
  readonly use: PatternSlot | "last";
  readonly replacement: string;
  /** The delimiter after the pattern was typed, so a replacement follows. */
  readonly replaces: boolean;
  /** Where the flags start. */
  readonly next: number;
}

/** Neovim's `check_regexp_delim`. */
export function checkDelimiter(editor: Editor, delim: string): boolean {
  if (!/^[a-zA-Z]$/.test(delim)) return true;
  editor.emsg("E146: Regular expressions can't be delimited by letters");
  return false;
}

/** Whether `args` of `:s` give a pattern, rather than repeat the last one. */
export function hasPattern(args: string): boolean {
  return args !== "" && !/^[\s0-9cegriIp|"]/.test(args);
}

/** Neovim's `skip_substitute`: splits a replacement off at the delimiter. */
function skipSubstitute(
  args: string,
  from: number,
  delim: string,
): { replacement: string; next: number } {
  let p = from;
  while (p < args.length && args[p] !== delim) {
    if (args[p] === "\\" && p + 1 < args.length) p++;
    p = nextCol(args, p);
  }
  return {
    replacement: args.slice(from, p),
    next: Math.min(p + 1, args.length),
  };
}

/**
 * Splits `args`, a new pattern and replacement, at their delimiter; null for
 * a backslash that names no kept pattern (`\/`, `\?` and `\&` do).
 */
export function splitSubstitute(args: string): Pieces | null {
  if (args.startsWith("\\")) {
    const delim = args.charAt(1);
    if (delim === "" || !"/?&".includes(delim)) return null;
    return {
      pattern: "",
      use: delim === "&" ? "substitute" : "search",
      replaces: true,
      ...skipSubstitute(args, 2, delim),
    };
  }
  const delim = String.fromCodePoint(args.codePointAt(0) ?? 0);
  const rest = args.slice(delim.length);
  const { end, pattern } = skipRegexp(rest, delim);
  const replaces = rest.startsWith(delim, end);
  const from = delim.length + end + (replaces ? delim.length : 0);
  return {
    pattern,
    use: "last",
    replaces,
    ...skipSubstitute(args, from, delim),
  };
}

/** Flags typed after a replacement, and where they end. */
interface ParsedFlags {
  readonly flags: SubstituteFlags;
  /** `r`: an empty pattern is the last one used, not of the last `:s`. */
  readonly useLast: boolean;
  /** `c`, which the engine does not have. */
  readonly confirm: boolean;
  readonly next: number;
}

/** Neovim's `sub_parse_flags`; `&` keeps the flags of the last `:s`. */
export function parseFlags(
  args: string,
  from: number,
  last: SubstituteFlags,
): ParsedFlags {
  let p = from;
  let { all, error, count, ignoreCase } = last;
  let useLast = false;
  let confirm = false;
  if (args[p] === "&") p++;
  else {
    all = false;
    error = true;
    count = false;
    ignoreCase = null;
  }
  for (; p < args.length; p++) {
    const flag = args.charAt(p);
    if (flag === "g") all = !all;
    else if (flag === "c") confirm = !confirm;
    else if (flag === "n") count = true;
    else if (flag === "e") error = !error;
    else if (flag === "r") useLast = true;
    else if (flag === "i") ignoreCase = true;
    else if (flag === "I") ignoreCase = false;
    // `p`, `#` and `l` print the last line, which it shows anyway.
    else if (!"p#l".includes(flag)) break;
  }
  return {
    flags: { all, error, count, ignoreCase },
    useLast,
    confirm: confirm && !count,
    next: p,
  };
}

/** Neovim's `regtilde`: `~` stands for the previous replacement. */
function expandTilde(replacement: string, previous: string): string {
  let out = "";
  for (let p = 0; p < replacement.length; p++) {
    const ch = replacement.charAt(p);
    if (ch === "~") out += previous;
    else if (ch === "\\" && p + 1 < replacement.length)
      out += ch + replacement.charAt(++p);
    else out += ch;
  }
  return out;
}

/** Changes the case of a character, as `\u` and `\L` ask for. */
type Recase = (ch: string) => string;

/** One character in another case, unless that takes more than one. */
function recase(ch: string, changed: string): string {
  return Array.from(changed).length === 1 ? changed : ch;
}

const upper: Recase = (ch) => recase(ch, ch.toUpperCase());
const lower: Recase = (ch) => recase(ch, ch.toLowerCase());

/**
 * Neovim's `vim_regsub_both`: the text that replaces `match`, as the lines a
 * `\r` or a carriage return breaks it into.
 */
function replacementLines(
  replacement: string,
  match: RegexMatch,
  text: string,
): string[] {
  const lines = [""];
  const put = (ch: string): void => {
    lines[lines.length - 1] += ch;
  };
  let one: Recase | null = null;
  let all: Recase | null = null;
  const cased = (ch: string): string => {
    const change = one ?? all;
    one = null;
    return change ? change(ch) : ch;
  };
  const chars = Array.from(replacement);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] ?? "";
    const next = chars[i + 1];
    let group: number | null = ch === "&" ? 0 : null;
    if (ch === "\\" && next !== undefined) {
      i++;
      if (/^[0-9]$/.test(next)) group = Number(next);
      else if (next === "u") one = upper;
      else if (next === "U") all = upper;
      else if (next === "l") one = lower;
      else if (next === "L") all = lower;
      else if (next === "e" || next === "E") one = all = null;
      else if (next === "r") lines.push("");
      else if (next === "n") put("\0");
      else if (next === "t") put(cased("\t"));
      else if (next === "b") put(cased("\b"));
      else put(cased(next));
      if (group === null) continue;
    }
    if (group === null) {
      if (ch === "\r") lines.push("");
      else put(cased(ch));
      continue;
    }
    const matched =
      group === 0
        ? text.slice(match.start, match.end)
        : (match.groups[group - 1] ?? "");
    // A backslash and a carriage return in the text are copied as they are.
    for (const c of matched) put(c === "\\" || c === "\r" ? c : cased(c));
  }
  return lines;
}

/** Text a substitution put in, or a match when it only looks for them. */
export interface Substituted {
  readonly start: Position;
  readonly end: Position;
}

/** The range and the arguments of a `:s`. Lines are 1-based. */
export interface SubstituteCommand {
  /** `s`, or `&` or `~`, which take no pattern. */
  readonly name: "s" | "&" | "~";
  readonly args: string;
  readonly line1: number;
  readonly line2: number;
}

/** What a `:s` did, for the command after it and for a preview. */
export interface SubstituteResult {
  /** The rest of the line after `|`, or null. */
  readonly next: string | null;
  /** Every match, where it is once all are replaced. */
  readonly found: readonly Substituted[];
}

/**
 * Neovim's `do_sub`. With `preview` it does what 'inccommand' shows: nothing
 * is remembered or said, and without a second delimiter the matches stay.
 */
export function substitute(
  editor: Editor,
  command: SubstituteCommand,
  preview = false,
): SubstituteResult {
  const nothing: SubstituteResult = { next: null, found: [] };
  const { name, args } = command;
  let { line1, line2 } = command;
  if (editor.globalBusy === 0) editor.substituted = { matches: 0, lines: 0 };
  const before = editor.substituted.matches;
  const old = editor.substitute;

  let pattern = "";
  let use: PatternSlot | "last" = name === "~" ? "last" : "substitute";
  let replacement: string;
  let replaces = true;
  let toLineEnd = false;
  let p = 0;
  if (name === "s" && hasPattern(args)) {
    if (!checkDelimiter(editor, args.charAt(0))) return nothing;
    const pieces = splitSubstitute(args);
    if (pieces === null) {
      editor.emsg("E10: \\ should be followed by /, ? or &");
      return nothing;
    }
    ({ pattern, use, replacement, replaces, next: p } = pieces);
    if (!preview) editor.substitute = { ...old, replacement };
  } else {
    if (old.replacement === null) {
      editor.emsg("E33: No previous substitute regular expression");
      return nothing;
    }
    replacement = old.replacement;
    // Repeating with `:s` keeps the cursor at the end of the line after `$`.
    toLineEnd = editor.curswant === MAXCOL;
  }

  const parsed = parseFlags(args, p, old.flags);
  const { flags } = parsed;
  if (parsed.useLast) use = "last";
  p = parsed.next;
  if (!preview) editor.substitute = { ...editor.substitute, flags };
  while (isWhite(args.charAt(p))) p++;
  const digits = /^\d+/.exec(args.slice(p))?.[0];
  if (digits !== undefined) {
    const count = Number(digits);
    if (count === 0 && flags.error) {
      editor.emsg("E939: Positive count required");
      return nothing;
    }
    p += digits.length;
    line1 = line2;
    line2 = Math.min(line2 + count - 1, editor.lineCount);
  }
  while (isWhite(args.charAt(p))) p++;
  let next: string | null = null;
  if (p < args.length && args[p] !== '"') {
    if (args[p] !== "|") {
      editor.emsg(`E488: Trailing characters: ${args.slice(p)}`);
      return nothing;
    }
    next = args.slice(p + 1);
  }
  if (parsed.confirm && !preview) {
    editor.emsg("E488: Confirming each match (c) is not available here");
    return nothing;
  }
  if (replacement.startsWith("\\=")) {
    editor.emsg("E488: Expressions (\\=) are not available here");
    return nothing;
  }

  const compiled = searchRegcomp(editor, pattern, ["substitute"], use);
  if (compiled === null) {
    if (flags.error) editor.emsg("E476: Invalid command");
    return nothing;
  }
  const regex =
    flags.ignoreCase === null
      ? compiled
      : { ...compiled, ignoreCase: flags.ignoreCase, must: "" };
  const expanded = expandTilde(replacement, old.tilde);
  if (!preview) editor.substitute = { ...editor.substitute, tilde: expanded };

  const start = { ...editor.cursor };
  const cursor = editor.cursor;
  const found: Substituted[] = [];
  let savedUndo = false;
  let gotMatch = false;
  let last = line2;
  for (let lnum = line1; lnum <= last; lnum++) {
    let match = execRegex(regex, editor.lines[lnum - 1] ?? "", 0);
    if (!match) continue;
    if (!gotMatch) editor.setPcmark();
    gotMatch = true;
    cursor.line = lnum - 1;
    const text = editor.lines[lnum - 1] ?? "";
    /** The new text of the line, up to `copied` in the old one. */
    let built = "";
    let copied = 0;
    let replaced = false;
    let counted = false;
    let from = 0;
    let previous = -1;
    while (match) {
      if (match.end === from && from === previous) {
        // An empty match right after another match does not count.
        if (from >= text.length) break;
        from = nextCol(text, from);
      } else {
        from = match.end;
        previous = from;
        editor.substituted.matches++;
        counted = true;
        if (preview && !replaces) {
          found.push({
            start: { line: lnum - 1, col: match.start },
            end: { line: lnum - 1, col: match.end },
          });
        } else if (!flags.count) {
          built += text.slice(copied, match.start);
          copied = match.end;
          cursor.col = 0;
          replaced = true;
          const lines = replacementLines(expanded, match, text);
          const at = { line: lnum - 1, col: built.length };
          for (const line of lines.slice(0, -1)) {
            // Neovim's `u_inssub`, and `ml_append` before the line.
            editor.uSave(lnum - 1, lnum, lnum + 1);
            editor.insertLines(lnum - 1, [built + line], lnum);
            built = "";
            lnum++;
            last++;
            cursor.line++;
          }
          built += lines.at(-1) ?? "";
          found.push({ start: at, end: { line: lnum - 1, col: built.length } });
          if (!savedUndo) editor.uSaveCursor();
          savedUndo = true;
        }
      }
      if (!flags.all || from >= text.length) break;
      match = execRegex(regex, text, from);
    }
    if (replaced) {
      // Neovim's `u_savesub`.
      editor.uSave(lnum - 1, lnum + 1, lnum + 1);
      editor.setText(built + text.slice(copied), lnum - 1);
    }
    if (counted) editor.substituted.lines++;
  }

  if (flags.count) editor.cursor = start;
  if (editor.substituted.matches > before) {
    if (editor.globalBusy === 0) {
      if (toLineEnd) editor.coladvance(MAXCOL);
      else editor.beginlineWhite(true);
      if (!preview) substituteMessage(editor, flags.count);
    }
  } else if (editor.globalBusy === 0 && !gotMatch && flags.error && !preview) {
    const slot = editor.search.substitute;
    editor.emsg(`E486: Pattern not found: ${slot?.text ?? pattern}`);
  }
  return { next, found };
}

/**
 * Neovim's `do_sub_msg`: says how much was replaced, or matched for a `count`.
 */
export function substituteMessage(editor: Editor, count: boolean): void {
  const { matches, lines } = editor.substituted;
  if (matches <= REPORT && !count) return;
  const what = count ? "match" : "substitution";
  const many = count ? "matches" : "substitutions";
  editor.message = `${matches} ${matches === 1 ? what : many} on ${lines} line${
    lines === 1 ? "" : "s"
  }`;
}
