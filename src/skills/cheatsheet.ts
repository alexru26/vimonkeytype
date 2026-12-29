/**
 * What each skill's keys do, a line each, with a small example. Only the
 * text before and the keys are written here: the text after comes from the
 * engine, so an example cannot be wrong.
 */
import { createState, feedKeys, type EditorState, type Flavor } from "@/vim";
import type { GroupId } from "./catalog";

export interface CheatExample {
  /** The text before, with a `|` in front of the cursor. */
  readonly before: string;
  /** The keys typed, in vim notation. */
  readonly keys: string;
}

export interface CheatEntry {
  /** The keys as listed, such as `f{char}`. */
  readonly keys: string;
  readonly does: string;
  /** The same in Vim, where it differs. */
  readonly inVim?: string;
  readonly example?: CheatExample;
}

function entry(
  keys: string,
  does: string,
  before?: string,
  typed = keys,
): CheatEntry {
  return before === undefined
    ? { keys, does }
    : { keys, does, example: { before, keys: typed } };
}

export const CHEAT_SHEET: Readonly<Record<GroupId, readonly CheatEntry[]>> = {
  "basic-movement": [
    entry("h", "left", "on|e"),
    entry("j", "down", "|one\ntwo"),
    entry("k", "up", "one\n|two"),
    entry("l", "right", "|one"),
    entry("+", "first letter of the next line", "o|ne\n  two"),
    entry("-", "first letter of the line above", "  one\nt|wo"),
    entry("{count}j", "that many lines down", "|one\ntwo\nthree", "2j"),
  ],
  "word-motions": [
    entry("w", "start of the next word", "|one two"),
    entry("b", "back to the start of a word", "one tw|o"),
    entry("e", "end of the word", "|one two"),
    entry("ge", "back to the end of the word before", "one tw|o"),
  ],
  "bigword-motions": [
    entry("W", "next word, only blanks part them", "|a.b(c) d"),
    entry("B", "back to the start of a WORD", "x a.b(|c)"),
    entry("E", "end of the WORD", "|a.b(c) d"),
    entry("gE", "back to the end of the WORD before", "a.b(c) |d"),
  ],
  "line-positions": [
    entry("0", "first column", "  one t|wo"),
    entry("^", "first letter of the line", "  one t|wo"),
    entry("$", "end of the line", "o|ne two"),
    entry("g_", "last letter of the line", "o|ne two  "),
  ],
  "find-in-line": [
    entry("f{char}", "onto the next {char}", "|call(a, b)", "f,"),
    entry("F{char}", "back onto {char}", "call(a, |b)", "F("),
    entry("t{char}", "just before the next {char}", "|call(a, b)", "t("),
    entry("T{char}", "back to just after {char}", "call(a, |b)", "T("),
    entry(";", "the same find again", "|a, b, c", "f,;"),
    entry(",", "the same find the other way", "|a, b, c", "2f,,"),
  ],
  "line-jumps": [
    entry("gg", "first line", "one\ntwo\n|three"),
    entry("G", "last line", "|one\ntwo\nthree"),
    entry(
      "{n}G",
      "line {n}, and {n}gg does the same",
      "|one\ntwo\nthree",
      "2G",
    ),
  ],
  "sentences-paragraphs": [
    entry(")", "start of the next sentence", "|One. Two."),
    entry("(", "back to the start of a sentence", "One. Tw|o."),
    entry("}", "blank line after the paragraph", "|one\ntwo\n\nsix"),
    entry("{", "blank line before the paragraph", "one\n\nfive\n|six"),
  ],
  "matching-pair": [entry("%", "the bracket that matches", "if |(a(b))")],
  search: [
    entry(
      "/{pattern}",
      "next match, once you press enter",
      "|one two",
      "/tw<CR>",
    ),
    entry("?{pattern}", "match before", "one two |six", "?on<CR>"),
    entry("n", "the same search again", "|a1 b1 c1", "/1<CR>n"),
    entry("N", "the same search the other way", "|a1 b1 c1", "/1<CR>nN"),
    entry("*", "next place with the word under the cursor", "|x = y + x"),
    entry("#", "place before with that word", "x = y + |x"),
  ],
  "screen-scrolling": [
    entry("H", "first line of the window"),
    entry("M", "middle line of the window"),
    entry("L", "last line of the window"),
    entry("<C-d>", "half a window down"),
    entry("<C-u>", "half a window up"),
    entry("<C-f>", "a window down"),
    entry("<C-b>", "a window up"),
    entry("<C-e>", "scroll down a line, the cursor stays"),
    entry("<C-y>", "scroll up a line, the cursor stays"),
    entry("zz", "put the cursor line in the middle"),
    entry("zt", "put the cursor line at the top"),
    entry("zb", "put the cursor line at the bottom"),
  ],
  "marks-jumplist": [
    entry("m{a-z}", "set a mark here"),
    entry("`{a-z}", "to the mark", "one |two\nsix", "maj`a"),
    entry(
      "'{a-z}",
      "to the first letter of its line",
      "one |two\nsix",
      "maj'a",
    ),
    entry("``", "back to before the last jump", "one |two\nsix", "G``"),
    entry(
      "''",
      "back to the line before the last jump",
      "one |two\nsix",
      "G''",
    ),
    entry("<C-o>", "back through the jumps", "one |two\nsix", "G<C-o>"),
    entry("<C-i>", "forward again", "one |two\nsix", "G<C-o><C-i>"),
  ],
  "insert-append": [
    entry("i", "type before the cursor", "a|c", "ib<Esc>"),
    entry("a", "type after the cursor", "|ac", "ab<Esc>"),
    entry("I", "type at the start of the line", "  two |six", "Ione <Esc>"),
    entry("A", "type at the end of the line", "o|ne", "A;<Esc>"),
  ],
  "open-line": [
    entry("o", "type on a new line below", "|one\nsix", "otwo<Esc>"),
    entry("O", "type on a new line above", "one\n|six", "Otwo<Esc>"),
  ],
  "insert-editing": [
    entry("<C-w>", "delete the word before", "|", "ione two<C-w>"),
    entry("<C-u>", "delete what you typed on the line", "|", "ione two<C-u>"),
    entry("<C-h>", "delete a character, like backspace", "|", "ione<C-h>"),
  ],
  "insert-put": [
    entry(
      "<C-r>{reg}",
      "type the text of a register",
      "|one two",
      'yiwA (<C-r>")<Esc>',
    ),
  ],
  "delete-operator": [
    entry("d{motion}", "delete up to where the motion goes", "|one two", "dw"),
    entry("dd", "delete the line", "|one\ntwo"),
    entry("D", "delete to the end of the line", "one| two"),
  ],
  "change-operator": [
    entry("c{motion}", "delete, then type", "|one two", "cwsix<Esc>"),
    entry("cc", "change the line, keep the indent", "  o|ne", "ccsix<Esc>"),
    entry("C", "change to the end of the line", "one |two", "Csix<Esc>"),
    entry("s", "change a character", "|one", "sO<Esc>"),
    entry("S", "change the line, like cc", "o|ne", "Ssix<Esc>"),
  ],
  "yank-put": [
    entry(
      "y{motion}",
      "copy up to where the motion goes",
      "|one two",
      "yiwA <Esc>p",
    ),
    entry("yy", "copy the line", "|one\ntwo", "yyjp"),
    {
      ...entry("Y", "copy to the end of the line", "|one\ntwo", "YP"),
      inVim: "copy the line, like yy",
    },
    entry("p", "put after the cursor, or below", "|one\ntwo", "ddp"),
    entry("P", "put before the cursor, or above", "one\n|two", "ddP"),
  ],
  "case-operators": [
    entry("gu{motion}", "to lower case", "|ONE two", "guw"),
    entry("gU{motion}", "to upper case", "|one two", "gUw"),
    entry("g~{motion}", "swap the case", "|One two", "g~w"),
    entry("guu", "the line to lower case", "O|NE Two"),
    entry("gUU", "the line to upper case", "o|ne two"),
    entry("g~~", "swap the case of the line", "O|ne Two"),
  ],
  indent: [
    entry(">{motion}", "indent the lines of the motion", "|one\ntwo", ">j"),
    entry("<{motion}", "take an indent off them", "    |one\n    two", "<lt>j"),
    entry(">>", "indent the line", "|one"),
    entry("<<", "take an indent off the line", "    |one", "<lt><lt>"),
  ],
  "single-chars": [
    entry("x", "delete the character", "o|one"),
    entry("X", "delete the one before", "oo|ne"),
    entry("r{char}", "replace the character", "|cat", "rb"),
    entry("~", "swap its case and step on", "|one"),
  ],
  "replace-mode": [entry("R", "type over the text", "|one two", "Rsix<Esc>")],
  join: [
    entry("J", "join the next line on, with a space", "|one\n  two"),
    entry("gJ", "join it on as it is", "|one\ntwo"),
  ],
  increment: [
    entry("<C-a>", "add one to the number", "x = |9"),
    entry("<C-x>", "take one from the number", "x = |9"),
    entry("{count}<C-a>", "add {count}", "x = |9", "5<C-a>"),
  ],
  "dot-repeat": [entry(".", "the last change again", "|one two six", "dw.")],
  "word-objects": [
    entry("iw", "the word", "one t|wo six", "diw"),
    entry("aw", "the word and its blanks", "one t|wo six", "daw"),
    entry("iW", "the WORD, only blanks part them", "x a.|b(c) y", "diW"),
    entry("aW", "the WORD and its blanks", "x a.|b(c) y", "daW"),
  ],
  "sentence-objects": [
    entry("is", "the sentence", "One. T|wo. Six.", "dis"),
    entry("as", "the sentence and its blanks", "One. T|wo. Six.", "das"),
    entry("ip", "the paragraph", "o|ne\ntwo\n\nsix", "dip"),
    entry("ap", "the paragraph and its blank lines", "o|ne\ntwo\n\nsix", "dap"),
  ],
  "quote-objects": [
    entry('i"', "inside the quotes", 'say "o|ne"', 'di"'),
    entry('a"', "the quotes and all", 'say "o|ne"', 'da"'),
    entry("i'", "the same for single quotes", "say 'o|ne'", "di'"),
    entry("a'", "with the quotes", "say 'o|ne'", "da'"),
    entry("i`", "the same for backticks", "say `o|ne`", "di`"),
    entry("a`", "with the backticks", "say `o|ne`", "da`"),
  ],
  "bracket-objects": [
    entry("i(", "inside the parentheses, also ib", "f(a|, b)", "di("),
    entry("a(", "the parentheses and all", "f(a|, b)", "da("),
    entry("i[", "inside the square brackets", "x[a|, b]", "di["),
    entry("a[", "the square brackets and all", "x[a|, b]", "da["),
    entry("i{", "inside the braces, also iB", "x{a|, b}", "di{"),
    entry("a{", "the braces and all", "x{a|, b}", "da{"),
    entry("i<", "inside the angle brackets", "T<a|, b>", "di<lt>"),
    entry("a<", "the angle brackets and all", "T<a|, b>", "da<lt>"),
  ],
  "tag-objects": [
    entry("it", "inside the tag", "<b>o|ne</b>", "dit"),
    entry("at", "the tag and all", "x <b>o|ne</b>", "dat"),
  ],
  "visual-char": [
    entry("v", "select by character, then move", "|one two", "ve"),
    entry("v…d", "and act on the selection", "|one two", "ved"),
  ],
  "visual-line": [
    entry("V", "select whole lines", "o|ne\ntwo\nsix", "Vj"),
    entry("V…d", "and act on them", "o|ne\ntwo\nsix", "Vjd"),
  ],
  "visual-block": [
    entry("<C-v>", "select a block", "|one\ntwo", "<C-v>jl"),
    entry(
      "I",
      "type before the block on every line",
      "|one\ntwo",
      "<C-v>jI# <Esc>",
    ),
    entry(
      "A",
      "type after the block on every line",
      "|one\ntwo",
      "<C-v>j$A;<Esc>",
    ),
  ],
  "visual-extras": [
    entry("o", "go to the other end of the selection", "a o|ne b", "veoh"),
    entry("gv", "select the last area again", "|one two", "ve<Esc>$gv"),
  ],
  "named-registers": [
    entry('"{a-z}', "use that register", "|one two", '"ayiwwviw"ap'),
    entry(
      '"{A-Z}',
      "add to that register",
      "|one two",
      '"ayiww"AyiwA <Esc>"ap',
    ),
    entry('"0', "the last text copied, not deleted", "|one two", 'yiwwdiw"0p'),
    entry('"_', "delete without keeping the text", "|one two", 'yiww"_diwp'),
  ],
  macros: [
    entry("q{reg}", "record keys, q again stops", "|1\n1", "qa<C-a>jq"),
    entry("@{reg}", "run the recorded keys", "|1\n1\n1", "qa<C-a>jq@a"),
    entry("@@", "run the last one again", "|1\n1\n1\n1", "qa<C-a>jq@a@@"),
  ],
  substitute: [
    entry(
      ":s/{old}/{new}/",
      "replace the first match on the line",
      "|a a\na a",
      ":s/a/b/<CR>",
    ),
    entry("…/g", "replace every match on it", "|a a\na a", ":s/a/b/g<CR>"),
    entry(
      ":%s/{old}/{new}/",
      "do it on every line",
      "|a a\na a",
      ":%s/a/b/<CR>",
    ),
    entry("&", "the last replacement again", "|a a\na a", ":s/a/b/<CR>j&"),
  ],
  "ex-lines": [
    entry(":{range}d", "delete the lines", "|one\ntwo\nsix", ":1,2d<CR>"),
    entry(
      ":{range}m {line}",
      "move them below a line",
      "|one\ntwo\nsix",
      ":m2<CR>",
    ),
    entry(":{range}t {line}", "copy them below a line", "|one\ntwo", ":t2<CR>"),
    entry(":{range}>", "indent them", "|one\ntwo", ":%><CR>"),
    entry(
      ":{range}<",
      "take an indent off them",
      "    |one\n    two",
      ":%<lt><CR>",
    ),
  ],
  "ex-global": [
    entry(
      ":g/{pattern}/{cmd}",
      "run a command on lines that match",
      "|a1\nb\na2",
      ":g/a/d<CR>",
    ),
    entry(
      ":v/{pattern}/{cmd}",
      "run it on lines that do not",
      "|a1\nb\na2",
      ":v/a/d<CR>",
    ),
  ],
  "ex-normal": [
    entry(
      ":{range}norm {keys}",
      "type keys on each line",
      "|one\ntwo",
      ":%norm A;<CR>",
    ),
  ],
  commenting: [
    entry("gc{motion}", "comment the lines, or uncomment", "|one\ntwo", "gcj"),
    entry("gcc", "the same for the line", "|one\ntwo"),
  ],
  "neovim-mappings": [
    entry("Q", "run the macro recorded last", "|1\n1\n1", "qa<C-a>jqQ"),
  ],
  surround: [
    entry(
      "ys{motion}{char}",
      "put a pair around the text",
      "|one two",
      "ysiw)",
    ),
    entry("yss{char}", "around the whole line", "o|ne two", 'yss"'),
    entry("ds{char}", "take the pair off", "f(o|ne)", "ds)"),
    entry("cs{old}{new}", "change one pair to another", 'x = "o|ne"', "cs\"'"),
    entry("S{char}", "around the selection", "|one two", "veS]"),
  ],
};

/** The editor before and after an example. */
export function playExample(
  { before, keys }: CheatExample,
  flavor: Flavor,
): { before: EditorState; after: EditorState } {
  const at = before.indexOf("|");
  const above = before.slice(0, at).split("\n");
  const start = createState(
    (before.slice(0, at) + before.slice(at + 1)).split("\n"),
    { line: above.length - 1, col: (above.at(-1) ?? "").length },
    {
      flavor,
      shiftwidth: 4,
      expandtab: true,
      commentstring: "// %s",
      surround: flavor === "neovim",
    },
  );
  return { before: start, after: feedKeys(start, keys) };
}
