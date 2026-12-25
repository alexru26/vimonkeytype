/**
 * Differential tests: every case runs through the vim engine and through a
 * real headless Neovim, and the resulting buffer, cursor and mode must match.
 */
import { describe, expect, it } from "vitest";
import { TEXTS, text } from "./corpus";
import type { EditorCase, CaseOptions, Position } from "./editor-driver";
import { createEngineDriver } from "./engine-driver";
import { createNvimDriver } from "./nvim-driver";

const engine = createEngineDriver();
const nvim = createNvimDriver();

async function expectSameAsNvim(testCase: EditorCase): Promise<void> {
  const [actual, expected] = await Promise.all([
    engine.run(testCase),
    nvim.run(testCase),
  ]);
  if (expected.mode === "cmdline") {
    // While 'incsearch' shows a match on another line, Neovim's
    // `getjumplist()` has an entry for the start, which no command made.
    actual.jumplist = expected.jumplist;
  }
  expect(actual, JSON.stringify(testCase)).toEqual(expected);
}

/** A few interesting cursor positions in a buffer: ends, middles, blanks. */
function cursors(lines: readonly string[]): Position[] {
  const picks: Position[] = [
    { line: 0, col: 0 },
    {
      line: lines.length - 1,
      col: Math.max((lines.at(-1) ?? "").length - 1, 0),
    },
  ];
  const mid = Math.floor(lines.length / 2);
  const midLine = lines[mid] ?? "";
  // Snap to the start of a character.
  const col = Array.from(midLine)
    .slice(0, Math.floor(Array.from(midLine).length / 2))
    .join("").length;
  picks.push({ line: mid, col });
  return picks;
}

/**
 * Indent settings besides Neovim's defaults: the practice editor's four
 * spaces, and a 'shiftwidth' below 'tabstop' that mixes tabs and spaces.
 */
const OPTION_SETS: Readonly<Record<string, CaseOptions>> = {
  "et sw=4": { tabstop: 4, shiftwidth: 4, expandtab: true },
  "noet sw=4": { tabstop: 8, shiftwidth: 4, expandtab: false },
};

/**
 * A 'commentstring' for each text, as its filetype would set it, and a text
 * of comments that only nearly match, for the `gc` cases.
 */
const COMMENTSTRINGS: Readonly<Record<string, string>> = {
  go: "// %s",
  c: "/* %s */",
  rust: "// %s",
  html: "<!-- %s -->",
  js: "// %s",
  nroff: '.\\" %s',
  prose: "# %s",
  blank: "# %s",
  unicode: "-- %s",
  numbers: "%s",
};
const COMMENTED = [
  "// header",
  "//",
  "int main() {",
  "    // indented",
  "\t//tab comment  ",
  "    code(); // trailing",
  "",
  "  ",
  "//   spaced",
  "}",
  "/* block */",
  "x //",
];

function commentCases(keyLists: readonly string[]): EditorCase[] {
  const texts: [readonly string[], string][] = [
    ...Object.entries(COMMENTSTRINGS).map(
      ([name, cs]) => [text(name), cs] as [readonly string[], string],
    ),
    [COMMENTED, "// %s"],
    [COMMENTED, "/* %s */"],
    [COMMENTED, "//%s"],
  ];
  return texts.flatMap(([lines, commentstring]) =>
    cursors(lines).flatMap((cursor) =>
      keyLists.map((keys) => ({
        lines: [...lines],
        cursor,
        keys,
        options: { commentstring },
      })),
    ),
  );
}

function casesFor(
  keyLists: readonly string[],
  names = Object.keys(TEXTS),
  options?: CaseOptions,
): EditorCase[] {
  return names.flatMap((name) =>
    cursors(text(name)).flatMap((cursor) =>
      keyLists.map((keys) => ({
        lines: [...text(name)],
        cursor,
        keys,
        ...(options && { options }),
      })),
    ),
  );
}

function caseName(c: EditorCase): string {
  const name = Object.entries(TEXTS).find(
    ([, lines]) => lines.join("\n") === c.lines.join("\n"),
  )?.[0];
  const indent = Object.entries(OPTION_SETS).find(
    ([, o]) =>
      o.tabstop === c.options?.tabstop &&
      o.shiftwidth === c.options?.shiftwidth &&
      o.expandtab === c.options?.expandtab,
  )?.[0];
  const flavor = c.options?.flavor === "vim" ? "vim" : undefined;
  const cs = c.options?.commentstring;
  const options = [indent, flavor, cs && `cms=${cs}`]
    .filter(Boolean)
    .join(", ");
  return `${name ?? "text"}${options ? ` (${options})` : ""} @${c.cursor.line}:${c.cursor.col} ${JSON.stringify(c.keys)}`;
}

const MOTIONS: Record<string, string[]> = {
  "basic movement": [
    "<NL>",
    "3<NL>",
    "d<NL>",
    "h",
    "4h",
    "l",
    "5l",
    "50l",
    "j",
    "3j",
    "k",
    "2k",
    "jjjkh",
    "<BS>",
    "4<BS>",
    "<C-h>",
    " ",
    "9 ",
    "99j",
    "+",
    "3+",
    "99+",
    "-",
    "2-",
    "99-",
    "<CR>",
    "4<CR>",
    "$+",
    "$-j",
    "+k",
    "G+",
    "gg-",
  ],
  "word motions": [
    "w",
    "3w",
    "9w",
    "b",
    "2b",
    "9b",
    "e",
    "3e",
    "9e",
    "ge",
    "2ge",
    "9ge",
    "wbe",
    "jw",
    "eb",
  ],
  "WORD motions": ["W", "3W", "B", "2B", "E", "3E", "gE", "2gE", "9W", "9B"],
  "line positions": [
    "0",
    "^",
    "$",
    "2$",
    "9$",
    "g_",
    "2g_",
    "$0",
    "^$",
    "$j",
    "$jjk",
    "g_j",
    "$5j",
  ],
  "find in line": [
    "fe",
    "2fo",
    "Fa",
    "2Fe",
    "tx",
    "ts",
    "Ts",
    "fe;",
    "fe;;",
    "fe,",
    "ta;",
    "ta,",
    "Ta;",
    "2t ",
    "t;",
    ";",
    "f<Tab>",
    "Fz",
    "f.;",
    "3fz",
  ],
  "line jumps": ["gg", "G", "2G", "3gg", "99G", "jjG", "$G", "$gg", "lllG"],
  "sentences and paragraphs": [
    "(",
    ")",
    "2(",
    "2)",
    "5)",
    "5(",
    "{",
    "}",
    "2{",
    "2}",
    "9}",
    "9{",
    "j)",
    "$(",
  ],
  // A failed `f` right before `%` is avoided, see the note in nvim-driver.ts.
  "matching pair": [
    "%",
    "50%",
    "1%",
    "100%",
    "101%",
    "j%",
    "$%",
    "%%",
    "2j%",
    "f(l%",
    "f{h%",
    "w%",
    "e%",
    "0%",
  ],
  "counts and curswant": [
    "$jj",
    "lllljjj",
    "$kk",
    "4ljj",
    "wjj",
    "ejjj",
    "fejj",
    "G$gg",
    "0jj",
  ],
  "screen and scrolling": [
    "H",
    "M",
    "L",
    "3H",
    "3L",
    "99H",
    "99L",
    "GH",
    "GM",
    "ggL",
    "dL",
    "dH",
    "yM",
    "<C-e>",
    "3<C-e>",
    "20<C-e>",
    "99<C-e>",
    "<C-e>k",
    "<C-y>",
    "G<C-y>",
    "G5<C-y>",
    "G99<C-y>",
    "<C-d>",
    "<C-d><C-d>",
    "<C-d><C-d><C-d><C-d>",
    "3<C-d>",
    "3<C-d><C-d>",
    "G<C-d>",
    "<C-u>",
    "G<C-u>",
    "G<C-u><C-u>",
    "G4<C-u><C-u>",
    "<C-f>",
    "<C-f><C-f>",
    "2<C-f>",
    "<C-f><C-f><C-f><C-f><C-f>",
    "<C-b>",
    "G<C-b>",
    "G<C-b><C-b>",
    "<C-f><C-b>",
    "<C-f>j<C-b>",
    "$<C-d>",
    "$<C-f>",
    "zt",
    "zz",
    "zb",
    "Gzt",
    "Gzz",
    "Gzb",
    "20Gzt",
    "20Gzz",
    "20Gzb",
    "30zt",
    "30zz",
    "30zb",
    "z<CR>",
    "z.",
    "z-",
    "z+",
    "z^",
    "40z^",
    "40z+",
    "20Gz+",
    "zh",
    "zl",
    "z<Space>j",
    "dzt",
    "d<C-d>",
    "vzt",
    "v<C-d>d",
    "vjj<C-e>y",
    "V<C-f>d",
    "vL<Esc>",
    "<C-d>''",
    "L``",
    "<C-e><C-o>",
    "30Gzt<C-d>",
    "Gdgg",
    "G3dd",
    "20Gddzt",
    "20G<C-e><C-e>dd",
    "Gzt<C-y>dd",
    "Gzbu",
    "G<C-u>ix<Esc>",
    "<C-f>otyped<Esc>",
    "Lo<Esc>",
    "LO<Esc>",
    "Lj",
    "L3j",
    "Hk",
    "<C-f>H3k",
    "Gzt5k",
    "20Gzbj",
    "30G.",
    "Lix<CR><CR><CR><Esc>",
    "Lyy10p",
    "Lyy10P",
    "Ldd.",
    "LdGu",
  ],
  "marks and jumps": [
    // Setting and jumping to marks.
    "ma",
    "majj'a",
    "mallj`a",
    "maGmb'a'b`a",
    "mAjj'A",
    "m0G`0",
    "llmzgg`z",
    "jjmag'a",
    "jjmag`a",
    "'a",
    "`b",
    "'0",
    "m!",
    "m<Esc>",
    "'<Esc>",
    "'!",
    // The previous context mark.
    "''",
    "G''",
    "G``",
    "G''''",
    "Gk``",
    "3G''",
    "ggG''",
    "m'jj''",
    "jm`G``",
    "}''",
    "}}``",
    ")``",
    "(``",
    "%``",
    "50%``",
    "jj``",
    "dib``",
    "vib<Esc>``",
    "das``",
    "vas<Esc>''",
    "dit``",
    "'{",
    "'}",
    "`)",
    "`(",
    "G'{",
    // Visual marks.
    "vjj<Esc>gg'<lt>",
    "vjj<Esc>gg'>",
    "vjj<Esc>gg`>",
    "Vj<Esc>G`>",
    "Vj<Esc>G`<lt>",
    "jjvk<Esc>`<lt>",
    "jm<lt>Gm>'<lt>",
    // The jumplist.
    "<C-o>",
    "<Tab>",
    "<C-i>",
    "G<C-o>",
    "G<C-o><Tab>",
    "G<C-o><C-o>",
    "Ggg<C-o><C-o>",
    "Ggg<C-o><C-o><Tab><Tab>",
    "Ggg2<C-o>",
    "Ggg2<C-o>2<Tab>",
    "}}}<C-o><C-o>",
    "3G5G<C-o>j<C-o>",
    "G<C-o>G",
    "G<C-o>gg<C-o>",
    "jjmaG'a<C-o>",
    "G''<C-o>",
    "d<C-o>",
    "v<C-o>",
    // With operators.
    "jjmaggd'a",
    "jjllmaggd`a",
    "jjllmaggy`a",
    "jmaGd'a",
    "Gd''",
    "ld``",
    "jjmakd`a",
    "dma",
    "c'ax<Esc>",
    "jjmaggv'ad",
    "jjmaggv`ay",
    "jmavk'a",
    // Marks follow the text.
    "jjmaggOx<Esc>'a",
    "jjmaggdd'a",
    "jjmadd'a",
    "jjmadd`a",
    "jjmaggddu'a",
    "jjmaddu'a",
    "jjmaddu<C-r>'a",
    "jjmakJ'a",
    "jjmakJ`a",
    "jjllmakJu`a",
    "jjmaggyyp'a",
    "jjmaggyyP'a",
    "jjmaggp'a",
    "jjmaggOx<Esc>u'a",
    "jjmakdj'a",
    "jjmakdju'a",
    "jjma2Gdw'a",
    "jjllmax`a",
    "jjmaGddu''",
    "jjmaGdd<C-o>",
    "Gggdd<C-o>",
    "jGddkk<C-o>",
    "jjmaccx<Esc>'a",
    "jjmaccx<Esc>u'a",
    "jjmakA<CR>x<Esc>'a",
    "jjmakA<BS><Esc>'a",
    "jjllmak$x`a",
    "jjmAggdd'A",
    "jjmAdd'A",
    "jjmAddu'A",
    "jjmaGu",
    "ixx<Esc>Gu``",
    "ixx<Esc>Gu<C-o>",
  ],
  search: [
    // Searching forward and backward, again and the other way.
    "/e<CR>",
    "/e<CR>n",
    "/e<CR>nN",
    "/e<CR>3n",
    "3/e<CR>",
    "?e<CR>",
    "?e<CR>n",
    "?e<CR>N",
    "/in<CR>nnn",
    "/the<CR>",
    "/name<CR>",
    "/xyz<CR>",
    "/xyz<CR>n",
    "n",
    "N",
    "/<CR>",
    "/e<CR>/<CR>",
    "/e<CR>?<CR>",
    "/e<CR>//<CR>",
    "/e<CR>gg/<CR>",
    "/ <CR>n",
    // Patterns.
    "/^<CR>",
    "/$<CR>n",
    "/^$<CR>",
    "/^\\s*$<CR>n",
    "/\\<lt>t<CR>n",
    "/e\\><CR>",
    "/[aeiou]\\{2}<CR>n",
    "/[^a-z ]<CR>n",
    "/\\d\\+<CR>",
    "/\\u<CR>n",
    "/\\v(a|e)n<CR>n",
    "/\\vt(h|o)<CR>",
    "/\\Ve.<CR>",
    "/.<CR>",
    "/.*<CR>n",
    "/\\w\\+<CR>3n",
    "/e\\zsn<CR>",
    "/\\(<CR>",
    "/[<CR>",
    "/a**<CR>",
    "/\\%(e<CR>",
    "/\\cE<CR>",
    "/\\CE<CR>",
    "/E<CR>",
    // Offsets.
    "/e/e<CR>",
    "/e/e<CR>n",
    "/in/e+1<CR>nn",
    "/in/e-1<CR>n",
    "/in/s+1<CR>n",
    "/in/b-1<CR>N",
    "/e/+1<CR>",
    "/e/-<CR>n",
    "/e/3<CR>",
    "?e?e<CR>n",
    "?in?s-1<CR>nn",
    "/e/e<CR>/<CR>",
    "/e/e<CR>//<CR>",
    "/e/;/n<CR>",
    "/e/e;?a<CR>",
    "/e/;x<CR>",
    // The word under the cursor.
    "*",
    "#",
    "*n",
    "#N",
    "2*",
    "g*",
    "g#",
    "w*",
    "ww#",
    "$*",
    "*`'",
    "*``",
    "*<C-o>",
    // Operators.
    "d/e<CR>",
    "d/e<CR>.",
    "d/e/e<CR>",
    "d/e/+1<CR>",
    "d/e/-1<CR>",
    "c/e<CR>X<Esc>",
    "c/e<CR>X<Esc>n.",
    "y/e<CR>P",
    "d?e<CR>",
    "d?e?e<CR>",
    "dn",
    "/e<CR>dn",
    "/e<CR>dN",
    "d*",
    "d#",
    "c*X<Esc>",
    "y#",
    "d/xyz<CR>",
    "d2/e<CR>",
    "2d/e<CR>",
    "gU/e<CR>",
    "d/e<CR>u",
    "d/$<CR>",
    "d/^<CR>",
    // Visual mode.
    "v/e<CR>",
    "v/e<CR>d",
    "vj/e<CR>y",
    "v?e<CR>d",
    "V/e<CR>d",
    "<C-v>/e<CR>d",
    "v/e/e<CR>d",
    "vn",
    "/e<CR>ggvnd",
    "/e<CR>GvNd",
    // Neovim's Visual mode `*` and `#` search for the selected text, which
    // has to stay in one line (the engine has no multi-line patterns).
    "v*",
    "v#",
    "vl*",
    "vl#",
    "lvl#",
    "vl2*",
    "viw*",
    "viw#",
    "V*",
    "V#",
    "<C-v>l*",
    "<C-v>l#",
    "v/e<CR><Esc>gv",
    // Typing the pattern.
    "/en<BS><CR>",
    "/e<BS><BS>",
    "/e<BS><BS>x",
    "/e<Esc>",
    "/e<Esc>n",
    "/e<C-h><C-h>",
    "/a b<C-w><CR>",
    "/a b<C-w><C-w><CR>",
    "/a(<C-w><CR>",
    "/ab<C-u>e<CR>",
    "/ab<C-u><BS>",
    "/<C-w><BS>",
    "d/e<Esc>",
    "d/e<BS><BS>x",
    "v/e<Esc>d",
    "yiw/<C-r>0<CR>",
    'yiw/<C-r>"<CR>',
    "yy/<C-r>0<CR>",
    "yj/<C-r>0<CR>",
    "/e<CR>/<C-r>/<CR>",
    "/e<CR>/<C-r><C-r>/n<CR>",
    "/<C-r>/<CR>",
    "/<C-r>a<CR>",
    "/<C-r><Esc>e<CR>",
    "/e<C-v><Tab><CR>",
    // Typing still in progress, with the match shown.
    "/e",
    "/in",
    "/xyz",
    "3/e",
    "?e",
    "/e/e",
    "d/e",
    "v/e",
    "/e<CR>/n",
    // Highlighting.
    "/e<CR><C-l>",
    "/e<CR><C-l>n",
    "<C-l>",
    "*<C-l>",
  ],
};

const INSERTS = [
  "ihello<Esc>",
  "ahi<Esc>",
  "Ifoo <Esc>",
  "Abar<Esc>",
  "ofoo<Esc>",
  "Obar<Esc>",
  "3ix<Esc>",
  "2Ayz<Esc>",
  "2ofoo<Esc>",
  "3Obar<Esc>",
  "ione<CR>two<Esc>",
  "A<CR><Esc>",
  "A<CR>x<Esc>",
  "o<Esc>",
  "o<Esc>k",
  "o<CR><CR>x<Esc>",
  "ifoo bar<C-w><Esc>",
  "A<C-w><Esc>",
  "A<C-w><C-w><Esc>",
  "$i<C-w><Esc>",
  "A<C-u><Esc>",
  "A x<C-u><Esc>",
  "I<BS><Esc>",
  "i<BS><BS><Esc>",
  "0i<BS><Esc>",
  "j0i<BS><BS><Esc>",
  "A<Tab>x<Esc>",
  "o<Tab><Tab>x<CR><Esc>",
  "ab<BS>c<Esc>",
  "ifoo<C-w>bar<Esc>",
  "aé<Esc>",
  "iö<BS><Esc>",
  "2ia<CR>b<Esc>",
  "3A<C-w>x<Esc>",
  "I<C-u>x<Esc>",
  "o<BS>x<Esc>",
  "O<C-w>y<Esc>",
  "A<CR><Tab>x<CR><BS><BS>y<Esc>",
  "i    <BS>x<Esc>",
  "i<Tab>  <BS><BS>y<Esc>",
  "ihi",
  "o",
  "ihi<CR>",
  // The new line's indent comes from the text before the cursor.
  "a<CR>  <Esc>",
  "2li<CR>x<Esc>",
  // Insert start is a byte offset, so a wide character can hide it.
  "jjjjI<BS>日  <C-u><Esc>",
  "I<BS>日  <C-w><C-u><Esc>",
  // <Tab> in the indent, after it and in the middle of text.
  "I<Tab>x<Esc>",
  "I<Tab><Tab><BS>x<Esc>",
  "0i <Tab>x<Esc>",
  "0i   <Tab><Tab><Esc>",
  "i<Tab>x<Esc>",
  "a<Tab><Tab><BS><BS>x<Esc>",
  "A<Tab> <Tab>x<Esc>",
  "jjI<Tab><C-w>x<Esc>",
  "o<Tab><CR>x<Esc>",
  "O<Tab><Tab><Esc>",
  "3I<Tab><Esc>",
  "jI <Tab><C-u>x<Esc>",
];

/** Editing commands, with the registers they fill compared too. */
const EDITS: Record<string, string[]> = {
  "insert put": [
    "xR<C-r>-<Esc>",
    "x$R<C-r>-<Esc>",
    "dwlR<C-r>-<Esc>",
    "xjR<C-r>-<C-r>-<Esc>",
    "dwR<C-r>-<BS><BS><Esc>",
    "dw$R<C-r>-<Esc>",
    "xjR<C-r>-<Esc>k.",
    "dwjlR<C-r>-<Esc>j.",
    '"-yyo<C-r>-<Esc>',
    '"-yjjA<C-r>-<Esc>',
    '"-yjjR<C-r>-<Esc>u',
    '"-y}o<C-r>-<Esc>',
    '"-y}jR<C-r>-<Esc>',
    '"-yyo<C-r>-<Esc>u',
    '"-yjo<C-r>-<Esc>.',
    "Goa<CR>b<CR>c<Esc>",
    "Lo<C-r>0<Esc>",
    "yiwA <C-r>0<Esc>",
    'yiwA <C-r>"<Esc>',
    '"ayiwo<C-r>a<Esc>',
    '"ayyo<C-r>a<Esc>',
    '"ayjGo<C-r>a<Esc>',
    '"ay2wjI<C-r>a<Esc>',
    '"Ayiwo<C-r>A<Esc>',
    "yiwi<C-r>0<C-r>0<Esc>",
    "yiwi<C-r><Esc>x",
    "yiwi<C-r>!x<Esc>",
    "yiwi<C-r>zx<Esc>",
    "yiwi<C-r>_x<Esc>",
    "dwi<C-r>-<Esc>",
    "dwi<C-r>-<Esc>j.",
    "dwA <C-r>1<Esc>",
    "ddO<C-r>1<Esc>",
    "yiwA <C-r>0<Esc>j.",
    "yiw3A <C-r>0<Esc>",
    "yiwA <C-r>0<Esc>u",
    "yiwA <C-r>0<Esc>u<C-r>",
    "yiwR<C-r>0<Esc>",
    "yiwR<C-r>0<BS><BS><Esc>",
    "dwR<C-r>-<Esc>",
    "yyA<C-r>0x<Esc>",
    "<C-v>jly$o<C-r>0<Esc>",
    "yiwi<C-r><C-r>0<Esc>",
    "yiwcw<C-r>0<C-r>0<Esc>w.",
    '"qyiwA<C-r>q<Esc>',
    "yiwA<C-r>0<C-w><Esc>",
  ],
  registers: [
    '"ayw',
    '"ayy',
    '"Ayw',
    '"ayw"Ayw',
    '"ayy"Ayw',
    '"ayw"Ayy',
    '"ayw"Aywj"Ayy"ap',
    '"adw',
    '"Adw',
    '"add',
    '"Add',
    '"add"Add',
    '"ad)',
    '"Ad)',
    '"ax',
    '"aX',
    '"aD',
    '"aC<Esc>',
    '"as<Esc>',
    '"aS<Esc>',
    '"aY',
    '"ayiw',
    '2"ayw',
    '"a2yw',
    '2"a3yw',
    '"a"byw',
    '2"a"b3dw',
    '"ayw"ap',
    '"ayw"aP',
    '"ayw2"ap',
    '"ayw"bdw"ap"bp',
    '"ayy"ap',
    '"ayyj"aP',
    '"ayw"Ap',
    '"ap',
    '"zp',
    '"_dw',
    '"_dd',
    '"_dwp',
    'yw"_dwp',
    'yw"_ddP',
    '"_x',
    '"_yw',
    '"_p',
    '"_P',
    'ywdw"0p',
    'yyddj"0P',
    'dd"1p',
    'dddd"2p',
    'dddd"1p.',
    'dddddd"1pu.u.',
    'dw"-p',
    'dw""p',
    '""yw',
    '""dw',
    '""ywp',
    '"0dw',
    '"1yy',
    '"1dd',
    '"-yw',
    '"-dd',
    '"ayw"ap.',
    '"adw.',
    '"Adw.',
    '"ayw<C-v>j"ay',
    '"ayw<C-v>j"Ay',
    '<C-v>j"ay"Ayw',
    '<C-v>jl"ay"Ayy',
    'v"ay',
    'v"Ay',
    'vj"ad',
    'V"ay',
    'V"Ad',
    '"ayy"bywwv"bp',
    '"ayywv"ap',
    'yywv"_p',
    'yywv"_P',
    'yywv"1p',
    '"ayyjVj"ap',
    '"ayyjVj"aP',
    'ywwv"ap',
    '"a<Esc>',
    '"<Esc>',
    'd"ayw',
    '"!dw',
  ],
  delete: [
    "dw",
    "d2w",
    "2dw",
    "3d2w",
    "de",
    "db",
    "dge",
    "dW",
    "dE",
    "dB",
    "d$",
    "D",
    "2D",
    "d0",
    "d^",
    "dfe",
    "dte",
    "dFe",
    "dTe",
    "fed;",
    "fed,",
    "dj",
    "dk",
    "d2j",
    "dG",
    "dgg",
    "d}",
    "d{",
    "d2}",
    "d)",
    "d(",
    "d%",
    "jd%",
    "d3%",
    "dl",
    "dh",
    "x",
    "3x",
    "99x",
    "X",
    "2X",
    "dd",
    "3dd",
    "99dd",
    "d<CR>",
    "d+",
    "d-",
    "d ",
    "3d ",
    "d<BS>",
    "2d<BS>",
    "dg_",
    "$dw",
    "$x",
    "jdw",
    "dwdw",
    "wdb",
    "jjd2k",
    "Gdk",
    "Gdd",
    "dGdd",
    "d9w",
    "jdd",
    "d}d}",
    "dfx",
    "dtx",
    "d$x",
    "d2$",
    "jd0",
  ],
  change: [
    "cwfoo<Esc>",
    "cefoo<Esc>",
    "cbx<Esc>",
    "c$x<Esc>",
    "Cx<Esc>",
    "sx<Esc>",
    "3sx<Esc>",
    "Sx<Esc>",
    "ccx<Esc>",
    "2ccx<Esc>",
    "cc<Esc>",
    "S<Esc>",
    "cjx<Esc>",
    "c}x<Esc>",
    "cWx<Esc>",
    "c2wx<Esc>",
    "cw<Esc>",
    "c0x<Esc>",
    "ww cwx<Esc>",
    "$cwx<Esc>",
    "cw<CR>x<Esc>",
    "c3wab<Esc>",
    "jccx<Esc>",
    "cGx<Esc>",
    "cggx<Esc>",
    "c%x<Esc>",
    "c)x<Esc>",
    "ctex<Esc>",
    "2cc<Esc>",
    "jjcc<C-w>x<Esc>",
    "cw<BS><BS>x<Esc>",
    "cl<Esc>",
  ],
  "yank and put": [
    "yw",
    "yy",
    "yyp",
    "yyP",
    "ywP",
    "ywp",
    "y$p",
    "Yp",
    "2yyp",
    "yjp",
    "ykP",
    "y}p",
    "y%",
    "yiw",
    "p",
    "P",
    "3p",
    "ddp",
    "ddP",
    "xp",
    "3xp",
    "ddjp",
    "yy3p",
    "yw2P",
    "dwP",
    "d}p",
    "dkp",
    "yyGp",
    "ddGp",
    "dGp",
    "dGP",
    "dggP",
    "jyyggP",
    "yl$p",
    "y0",
    "ywwy$",
    "yyjddp",
    "xxxp",
    "dddd",
    "dwdwdw",
    "dd3dd",
    "dwdddd",
    "D$p",
    "yeP",
    "y2e",
    "ywu",
  ],
  case: [
    "g~w",
    "g~~",
    "g~g~",
    "gUw",
    "guu",
    "gugu",
    "gUU",
    "gUgU",
    "gU$",
    "g~iw",
    "gu}",
    "3g~~",
    "g~j",
    "gUe",
    "~",
    "5~",
    "99~",
    "g~h",
    "gu0",
    "jg~h",
    "jg~0",
    "$~",
    "g~G",
    "gUap",
    "g~)",
    "jgUk",
    "gU2w",
    "gUiW",
  ],
  indent: [
    ">>",
    "<lt><lt>",
    ">j",
    "3>>",
    ">}",
    "<lt>k",
    ">ip",
    "<lt><lt><lt><lt>",
    "jj>>",
    "G>>",
    ">G",
    "<lt>G",
    "j>>>>",
    ">w",
    "j<lt><lt>",
    "jjj<lt><lt>",
    ">2j",
    "5<lt><lt>",
    ">%",
    ">i{",
  ],
  join: [
    "J",
    "3J",
    "gJ",
    "3gJ",
    "99J",
    "JJ",
    "jJ",
    "GJ",
    "2J",
    "j3gJ",
    "4J",
    "jjJ",
    "jjjJ",
    "J$",
    "GkJ",
  ],
  replace: [
    "rx",
    "3rx",
    "99rx",
    "r<CR>",
    "2r<CR>",
    "jr<CR>",
    "$r<CR>",
    "r<Tab>",
    "3r<Tab>",
    "ré",
    "jjrx",
    "r ",
    "wr<CR>",
    "Rabc<Esc>",
    "Rab<BS><BS>x<Esc>",
    "3Rab<Esc>",
    "Rabc<CR>d<Esc>",
    "Rab<CR><BS>x<Esc>",
    "R<Tab>x<Esc>",
    "R<Tab><BS>x<Esc>",
    "Rabcdefghijklmnopqrstuvwxyz0123456789<Esc>",
    "Ra b<C-w>c<Esc>",
    "Rab<C-u>c<Esc>",
    "R<BS>x<Esc>",
    "jR<BS><BS>x<Esc>",
    "$Rxyz<Esc>",
    "Rx<CR><CR><BS><BS><BS>y<Esc>",
    "jjR<CR>x<Esc>",
    "R<CR><BS><BS>z<Esc>",
    "2R<CR>a<Esc>",
    "Rxy",
    "R",
    "jjjRé<BS>日<Esc>",
    "R<Tab><Tab><BS><Esc>",
  ],
  increment: [
    "<C-a>",
    "5<C-a>",
    "<C-x>",
    "10<C-x>",
    "w<C-a>",
    "$<C-a>",
    "j<C-a>",
    "j<C-x>",
    "j6<C-x>",
    "jj<C-a>",
    "jj<C-x>",
    "jjj<C-a>",
    "jjj<C-x>",
    "jjjw<C-a>",
    "jjjww<C-a>",
    "jjjwww<C-x>",
    "4j<C-a>",
    "5j<C-a>",
    "5j100<C-x>",
    "<C-a><C-a>",
    "f0<C-a>",
    "fb<C-a>",
    "f7<C-x>",
    "jf-<C-a>",
    "j$<C-a>",
    "jfl20<C-x>",
  ],
  "text objects": [
    "diw",
    "daw",
    "ciwx<Esc>",
    "yiwP",
    "diW",
    "daW",
    "d2aw",
    "2daw",
    "3diw",
    "d3aw",
    "jdiw",
    "$diw",
    "$daw",
    "dis",
    "das",
    "d2as",
    "jdis",
    "dip",
    "dap",
    "d2ap",
    "jdap",
    "jjdip",
    "di(",
    "da(",
    "dib",
    "dab",
    "di)",
    "di[",
    "da]",
    "di{",
    "daB",
    "diB",
    "di<lt>",
    "da>",
    "dit",
    "dat",
    "2dit",
    "jdit",
    "jjdat",
    "jjjdit",
    "4jwdit",
    "jwwwdat",
    'di"',
    'da"',
    "di'",
    "da'",
    "di`",
    "da`",
    "2di(",
    "ci(x<Esc>",
    "2da{",
    "jci{x<Esc>",
    "yi(P",
    "ya'p",
    "jf(di(",
    "jf{ci{x<Esc>",
    "jjjdi(",
    "jjjf(2di(",
    'jdi"',
    "jwdi'",
    "ciw<Esc>",
    "caw<Esc>",
    "cis<Esc>",
    "cit<Esc>",
    "jjjjcitx<Esc>",
    "gUiw",
    "g~aw",
    ">ip",
    "gUit",
    "guap",
    "dix",
    "dax",
    "d2ix",
    "diw.",
  ],
  "undo of replayed keys": [
    // A macro is one change, whatever it types.
    "qaA;<Esc>jq2@au",
    "qaA;<Esc>jq2@auu<C-r><C-r>",
    "qaA;<Esc>jq@a@auu<C-r>",
    "qaA;<Esc>xq@au",
    "qaofoo<Esc>jddq2@au<C-r>",
    "qaA;<Esc>qqb@ajq2@bu<C-r>",
    // Nothing left to undo or redo stops the macro.
    "qaujq@a",
    "qa<C-r>jq2@a",
    "xxqa2ujq@a",
    // `u` undoes only the change still open, whatever its count.
    "qax3uqxx@a",
    "xxqaA;<Esc>3uq@a",
    "xxqax2u<C-r>jq@a",
    // `.` replays an insert as one change too.
    "A;<Esc>j.uu<C-r><C-r>",
    "A;<Esc>j.j.2u2<C-r>",
    "A;<Esc>3.u<C-r>",
    "2A;<Esc>j3.u<C-r>",
    "onew<Esc>..uu<C-r>",
    "cwX<Esc>w2.uu<C-r>",
    "A x<C-w>y<Esc>j.uu<C-r>",
    // `.`, `u` and `<C-r>` inside a macro.
    "A;<Esc>jqa.jq2@auu<C-r>",
    "A;<Esc>qa.u<C-r>jq2@au",
    "A;<Esc>qa..u.jq@au<C-r>",
    "A x<C-w>y<Esc>qa.jq@au",
    // A macro on each selected line.
    "qaA;<Esc>qVj@au<C-r>",
    "A;<Esc>qa.uqVj@au",
    "xxxqauqVjj@a",
    // Nor does a `<C-r>` with nothing to redo close the change.
    "qax<C-r>qVjj@au",
    "qaofoo<Esc><C-r>qVjQu",
    "qadw2<C-r>qVjQu",
  ],
  macros: [
    // Recording and running.
    "qa",
    "qaq",
    "qadwq",
    "qadwqj@a",
    "qadwqj@aj@@",
    "qadwq2@a",
    "qaxjq@a",
    "qaxjq3@a",
    "qaihi<Esc>q",
    "qaihi<Esc>qj@a",
    "qaA;<Esc>jq3@a",
    "qaihi<BS>o<Esc>qj@a",
    "qaI- <Esc>jq@a@@",
    "qawq5@a",
    "qa3wq@a",
    "qaddq@a",
    "qaddq@au",
    "qaddq2@au",
    "qaddq@au<C-r>",
    "qadwq.",
    "qadwq@a.",
    "qaciwX<Esc>wq@a",
    "qaciwX<Esc>wq@a.",
    "qa}q@a",
    "qa*q@a",
    "qa/e<CR>q@a",
    "qa/e<CR>xq3@a",
    "qavjdq@a",
    "qaVyPq@a",
    "qa<C-v>jIx<Esc>q@a",
    // A failing command stops the macro, and with a count, all runs.
    "qafzq@a",
    "qadwjfzq@a",
    "qaxjq99@a",
    "qajxq99@a",
    "qahxq@a",
    // Also from inside another macro or `.`.
    'Ofz<Esc>0"ay$uO@ax<Esc>0"by$u@b',
    'Ofz<Esc>0"ay$uO.@ax<Esc>0"by$u@b',
    "qa.xq@a",
    // A macro that runs itself, until a command fails.
    "qaqqaj@aq@a",
    "qaqqaA;<Esc>j@aq@a",
    "qaA;<Esc>jq9999@a",
    // `;` repeats the last search a macro ran, but not one `.` replayed.
    "qafeqfo0@a;",
    "dfeqa.qfn0@a0;",
    // Appending, and registers that hold text.
    "qadwqqAjq@a",
    '"ayiwqAxq@a',
    "qaxqqAxq@a",
    // Text typed as commands, then run from a register.
    'Odwj<Esc>0"ay$u@a',
    'Odwj<Esc>"ayyu@a',
    'Odwj<Esc>yyu@"',
    "Ox<Esc>yiwu@0",
    'qadwq"ap',
    'qaihi<Esc>q"ap',
    // Other registers.
    "qbdwq@b",
    "q1xq@1",
    'q"lq@0',
    "qqxjq@q",
    "@a",
    "@@",
    "@!",
    "q!",
    "q<Esc>",
    "qq",
    "qaq@a",
    // `Q` runs the register recorded last.
    "Q",
    "qaxqQ",
    "qaxq2Q",
    "qaxq@aQ@@",
    "qaxqqbdwqQ",
    "qaqqbq@@",
    // With an operator, they cancel it.
    "d@a",
    "dq",
    "dQ",
    "qadwqd@a",
    // In Visual mode.
    "vqaq",
    "vjqadq",
    "qaxqv@a",
    "qadwqVj@a",
    "qadwqVjQ",
    "qa0xjqVj@a",
    "qaA;<Esc>qVjj@a",
    "qaixqVj@a",
    "qaddqVjj@a",
    "qadwqVj2@a",
    "qadwq<C-v>j@a",
    "qa3xqvj@a",
  ],
  // Neovim's built-in commenting, run with a 'commentstring' each.
  commenting: [
    "gcc",
    "3gcc",
    "gc3c",
    "gcj",
    "gck",
    "gc2j",
    "2gcj",
    "gcip",
    "gcap",
    "gcG",
    "gcgg",
    "gcw",
    "gciw",
    "gc$",
    "gcl",
    "gch",
    "gc0",
    "gc}",
    "gcc.",
    "gcj.",
    "gccj.",
    "gccjj.",
    "gccu",
    "gcjugcc",
    "gccu<C-r>",
    "gcc``",
    "gcc''",
    "mxjgcc`x",
    "mxgcgc'x",
    // The `gc` text object: the commented lines around the cursor.
    "gcgc",
    "gcgc.",
    "gcgcu",
    "gcgcgcgc",
    "jgcckgcgc",
    "gcjgcgc",
    "dgc",
    "dgc.",
    "dgcw",
    "dgcu",
    "ygc",
    "ygcP",
    "cgcX<Esc>",
    ">gc",
    "2>gc",
    "gUgc",
    "gccgUgc",
    // In Visual mode.
    "Vgc",
    "Vjgc",
    "Vjjgc.",
    "Vjgcu",
    "vgc",
    "vjgc",
    "vjlgc",
    "<C-v>jgc",
    "vipgc",
    "ggVGgc",
    "ggVGgcgv",
  ],
  "dot repeat": [
    "dw.",
    "dw..",
    "x.",
    "3x.",
    "x2.",
    "dd.",
    "dd2.",
    "cwfoo<Esc>w.",
    "ix<Esc>.",
    "3ix<Esc>.",
    "ix<Esc>2.",
    "Rab<Esc>j.",
    "rxl.",
    "~.",
    "J.",
    ">>.",
    "<lt><lt>.",
    "ddp.",
    "<C-a>.",
    "<C-a>3.",
    "2<C-x>.",
    "ofoo<Esc>.",
    "Abar<Esc>j.",
    "ciwx<Esc>w.",
    "dfe.",
    "dfe;.",
    "dte.",
    "cw<C-w>x<Esc>.",
    "A<C-u>x<Esc>j.",
    "r<CR>.",
    "jr<CR>j.",
    "gUiwww.",
    "g~~.",
    "yw.",
    ".",
    "2.",
    "dap.",
    "di(.",
    "S<Esc>.",
    "3ix<Esc>2.",
    "cc<Esc>j.",
    "dwu.",
    "ihi<Esc>u.",
    "dw.u",
    "dw.uu",
    "xu.",
    "2dd.u",
    "X.",
    "D.",
    "J2.",
    "Rx<BS>y<Esc>.",
    "pu.",
    "yyp.",
    "dfx.",
    "fed.",
    "fe;d;.",
    "ce<Esc>w.",
  ],
  undo: [
    "dwu",
    "ddu",
    "dwu<C-r>",
    "xxu",
    "xxuu",
    "3xu",
    "cwfoo<Esc>u",
    "Rab<Esc>u",
    "pu",
    "Ju",
    "~u",
    ">>u",
    "g~wu",
    "r<CR>u",
    "dGu",
    "dGpu",
    "<C-a>u",
    "dw.u",
    "dw.uu",
    "ddpu",
    "ddpuu",
    "ddpuu<C-r>",
    "yypu",
    "cc<Esc>u",
    "dipu",
    "3Jud",
    "rxu",
    "dGP",
    "dGPu",
    "dGPuu",
    "dGu<C-r>",
    "jdGu",
    "ggdGu<C-r>u",
    "dGix<Esc>",
    "dGix<Esc>u",
    "dGofoo<Esc>u",
    "dGpu<C-r>",
    "x<C-r>",
    "xuu<C-r><C-r>",
    "dw3u",
    "ddjddkuu",
  ],
  "operator pending": [
    // Not "d2", "di" or "dg": Neovim reads the rest of such a command without
    // answering requests, so its state cannot be read there.
    "d",
    "c",
    "y",
    "g~",
    "gu",
    "gU",
    ">",
    "<lt>",
    "2d",
    "d2d",
    "2y",
    "d<Esc>",
    "dx",
    "dp",
    "du",
    "d.",
    "dJ",
    "crx",
    "yP",
    "gUu",
    "gu~",
    "d~",
    "drx",
    "dI",
    "dA",
    "dR",
    "dgu",
    "d<C-a>",
    "di<Esc>",
    "c<Esc>",
    "y<Esc>w",
    "dhx",
    "d<Esc>x",
    "dqx",
  ],
};

/** Visual mode, in which every case starts with a selection. */
const VISUAL: Record<string, string[]> = {
  selecting: [
    "v",
    "V",
    "<C-v>",
    "v<Esc>",
    "vv",
    "VV",
    "<C-v><C-v>",
    "vV",
    "Vv",
    "v<C-v>",
    "ve<Esc>x",
    "v3l",
    "v99l",
    "v99l<Esc>",
    "v$",
    "v$<Esc>",
    "v$h",
    "v$lj",
    "vj",
    "v2j$",
    "Vjj",
    "V99j",
    "vk",
    "vG",
    "vgg",
    "vw",
    "v3w",
    "vb",
    "vge",
    "ve",
    "vE",
    "v0",
    "v^",
    "vg_",
    "v}",
    "v{",
    "v)",
    "v(",
    "v%",
    "vj%",
    "v50%",
    "V%",
    "<C-v>%",
    "vfe",
    "vte;",
    "v$%",
    "vl<BS><BS>",
    "v<CR>",
    "v+-",
    "v9 ",
    "<C-v>jl",
    "<C-v>j$",
    "<C-v>2jw",
    "<C-v>k",
    "$<C-v>j",
    "3v",
    "3V",
    "3<C-v>",
    "1v",
    "99V",
    "3v<Esc>",
    "v3<Esc>x",
    "v.",
    "v<C-r>",
    "vg<Esc>l",
    "vi<Esc>l",
    "vr<Esc>l",
  ],
  "other end and reselect": [
    "vwo",
    "vwoh",
    "vwoo",
    "vjohx",
    "Vjok",
    "Vkojd",
    "<C-v>jlo",
    "<C-v>jlO",
    "<C-v>jlOO",
    "<C-v>jlOo",
    "<C-v>jlOh",
    "<C-v>2jeOd",
    "vwO",
    "<C-v>j$O",
    "<C-v>2j$od",
    "<C-v>2j$hd",
    "<C-v>2j$hAx<Esc>",
    "gv",
    "vw<Esc>gv",
    "Vj<Esc>gv",
    "<C-v>jl<Esc>gv",
    "<C-v>j$<Esc>gv",
    "vwdgv",
    "Vjdgv",
    "vwygv",
    "vjd.gv",
    "vw<Esc>jVgv",
    "vw<Esc>jVgvgv",
    "vlohh<Esc>gv",
    "Vjyjvgvd",
    "vjJgv",
    "Vj>gv",
    "Vj>gv>",
    "vjcab<CR>c<Esc>gv",
    "vwpgv",
    "Vjdpgv",
    "jVdkpgv",
    "Vjygvyp",
    "Vdugv",
    "jVjdugv",
    "vjdu<C-r>gv",
    "VGdgv",
    "Vj<Esc>Oab<Esc>gv",
    "jVj<Esc>kddgv",
    "jvj<Esc>kJgv",
  ],
  "sizes of the last area": [
    "vwd1v",
    "vwy1v",
    "vwy2v",
    "Vjy1v",
    "Vjy2v",
    "vjy1v",
    "vj$y1v",
    "v$y1v",
    "<C-v>jly1v",
    "<C-v>jly2v",
    "<C-v>j$yj1v",
    "vey3V",
    "Vy2vd",
  ],
  delete: [
    "vd",
    "vx",
    "vX",
    "vD",
    "vwd",
    "vjd",
    "v2jd",
    "v$d",
    "vj$d",
    "Vd",
    "Vx",
    "VD",
    "VX",
    "Vjd",
    "VGd",
    "vGd",
    "vggd",
    "vGdp",
    "<C-v>d",
    "<C-v>jd",
    "<C-v>jld",
    "<C-v>2jex",
    "<C-v>2jeX",
    "<C-v>2jeD",
    "<C-v>2j$d",
    "<C-v>jdP",
    "<C-v>jldp",
    "w<C-v>kd",
    "vjdu",
    "<C-v>jldu",
    "vwdp",
    "Vdp",
    "V2jdP",
    "v%d",
    "v3lhd",
    "d%v<Esc>gv",
    "d%gv",
    "d%1v",
  ],
  yank: [
    "vy",
    "vwy",
    "vwyP",
    "vbyp",
    "vjyp",
    "v$yp",
    "Vyp",
    "Vjyjp",
    "vY",
    "vjYP",
    "<C-v>jY",
    "<C-v>jly",
    "<C-v>jlyp",
    "<C-v>jlyP",
    "<C-v>jlyGp",
    "<C-v>2jey$p",
    "<C-v>2jey3p",
    "<C-v>2jeyj2P",
    "<C-v>2j$yP",
    "<C-v>2j$y$p",
    "<C-v>y$p",
    "j<C-v>kyjp",
    "<C-v>2jeyjjwP",
    "<C-v>jlypu",
    "<C-v>jlyp.",
  ],
  change: [
    "vcx<Esc>",
    "vwcx<Esc>",
    "vsx<Esc>",
    "vjcx<Esc>",
    "v$cx<Esc>",
    "Vcx<Esc>",
    "Vjcx<Esc>",
    "vCx<Esc>",
    "vSx<Esc>",
    "vRx<Esc>",
    "VjRx<Esc>",
    "<C-v>jcx<Esc>",
    "<C-v>2jecxy<Esc>",
    "<C-v>2jeCxy<Esc>",
    "<C-v>2jeSxy<Esc>",
    "<C-v>2j$cxy<Esc>",
    "<C-v>2jscé<Esc>",
    "<C-v>2jcx<CR>y<Esc>",
    "<C-v>2jc<Esc>",
    "<C-v>2jcab<BS>c<Esc>",
    "<C-v>2jcx<Esc>u",
    "<C-v>2jlcx<Esc>.",
    "vwcx<Esc>w.",
    "Vcab<Esc>j.",
    "<C-v>jcx",
  ],
  "block insert": [
    "<C-v>jIx<Esc>",
    "<C-v>2jIxy<Esc>",
    "<C-v>2jlIxy<Esc>",
    "w<C-v>2jIxy<Esc>",
    "$<C-v>2jIxy<Esc>",
    "<C-v>2jAxy<Esc>",
    "<C-v>2jlAxy<Esc>",
    "<C-v>2jeAxy<Esc>",
    "<C-v>2j$Axy<Esc>",
    "w<C-v>2j$Axy<Esc>",
    "$<C-v>2jAxy<Esc>",
    "<C-v>Gwa<Esc>",
    "<C-v>GI# <Esc>",
    "<C-v>GA# <Esc>",
    "<C-v>G$A;<Esc>",
    "<C-v>2jIab<BS>c<Esc>",
    "<C-v>2jIx<CR>y<Esc>",
    "<C-v>2jAx<CR>y<Esc>",
    "<C-v>2jI<Esc>",
    "<C-v>2jA<Esc>",
    "w<C-v>2jI<BS>x<Esc>",
    "w<C-v>2jI<C-w>x<Esc>",
    "w<C-v>2jI<C-u>x<Esc>",
    "w<C-v>2jA<C-w>x<Esc>",
    "w<C-v>2jA<C-u>x<Esc>",
    "<C-v>2jI<Tab><Esc>",
    "<C-v>2jA<Tab><Esc>",
    "<C-v>2j3Ix<Esc>",
    "<C-v>2j2Ax<Esc>",
    "<C-v>2jIx<Esc>u",
    "<C-v>2jIx<Esc>u<C-r>",
    "<C-v>jIx<Esc>jj.",
    "<C-v>jlAx<Esc>jj.",
    "<C-v>j$Ax<Esc>j.",
    "<C-v>jIx",
    "<C-v>jIé<Esc>",
    "<C-v>IX<Esc>",
    "<C-v>AX<Esc>",
    "G<C-v>2kIx<Esc>",
    "G<C-v>2kAx<Esc>",
    "vIx<Esc>",
    "vAx<Esc>",
    "vjIx<Esc>",
    "vjAx<Esc>",
    "vwA!<Esc>",
    "v$A!<Esc>",
    "VI!<Esc>",
    "VA!<Esc>",
    "VjI!<Esc>",
    "VjA!<Esc>",
    "v2Ix<Esc>",
    "vwA!<Esc>j.",
    "<C-v>2jIx<Esc>gv",
  ],
  replace: [
    "vrx",
    "vwrx",
    "vjrx",
    "v$rx",
    "v2jrx",
    "Vrx",
    "Vjrx",
    "<C-v>jrx",
    "<C-v>2jerx",
    "<C-v>2j$rx",
    "<C-v>2jlr日",
    "<C-v>2jer日",
    "vwré",
    "vwr<CR>",
    "vjr<CR>",
    "<C-v>jr<CR>",
    "<C-v>2jlr<CR>",
    "vwr<Tab>",
    "<C-v>jr<Tab>",
    "<C-v>2jr ",
    "vwrxw.",
    "<C-v>jlrxj.",
    "vjrxu",
  ],
  case: [
    "v~",
    "vu",
    "vU",
    "vwU",
    "vw~",
    "vjU",
    "vj$U",
    "VU",
    "V~",
    "Vju",
    "vg~",
    "vjgu",
    "VgU",
    "<C-v>jU",
    "<C-v>2jeU",
    "<C-v>2j$~",
    "<C-v>2je~",
    "vwUw.",
    "VUj.",
    "<C-v>jUw.",
  ],
  indent: [
    "v>",
    "V>",
    "Vj>",
    "V<lt>",
    "Vj<lt>",
    "V3>",
    "Vj2<lt>",
    "vj>",
    "vj$>",
    "<C-v>j>",
    "<C-v>2j>",
    "w<C-v>2j>",
    "w<C-v>2j2>",
    "<C-v>2j<lt>",
    "w<C-v>2j<lt>",
    "w<C-v>2j2<lt>",
    "$<C-v>2k>",
    "Vj>.",
    "Vj>j.",
    "Vj2>j.",
    "Vj>j3.",
    "w<C-v>j>j.",
    "Vj>u",
  ],
  join: [
    "vJ",
    "VJ",
    "VjJ",
    "V2jJ",
    "V2jgJ",
    "vjJ",
    "v$J",
    "VGJ",
    "<C-v>jJ",
    "VjJ.",
    "V2jJu",
    "V2jgJj.",
  ],
  increment: [
    "v<C-a>",
    "V<C-a>",
    "v$<C-a>",
    "V<C-x>",
    "VG<C-a>",
    "VG5<C-a>",
    "VGg<C-a>",
    "VG3g<C-a>",
    "VGg<C-x>",
    "VG2g<C-x>",
    "<C-v>G<C-a>",
    "<C-v>G$<C-a>",
    "w<C-v>2j<C-x>",
    "vw<C-a>",
    "vj<C-x>",
    "vG<C-a>",
    "wv<C-a>",
    "fov$<C-a>",
    "f4vl<C-a>",
    "f-v$<C-x>",
    "jf5v<C-a>",
    "jf5v9<C-x>",
    "jf-v$9<C-a>",
    "VG<C-a>.",
    "VGg<C-a>gv<C-x>",
  ],
  put: [
    "vyvp",
    "ywwvep",
    "ywwveP",
    "ywwvepwvep",
    "ywwveP$p",
    "ywjVp",
    "ywjVP",
    "yyjvp",
    "yyjvep",
    "yyjVp",
    "yyjVjp",
    "yyVGp",
    "yyVGP",
    "ywVGp",
    "ywjv$p",
    "ywv2jp",
    "yjjvjp",
    "ywj<C-v>jp",
    "ywj<C-v>jP",
    "ywj<C-v>jl3p",
    "yyj<C-v>jlp",
    "yyj<C-v>jlP",
    "vjyjvep",
    "vjyj<C-v>jp",
    "<C-v>jlyjVp",
    "<C-v>jlyjvp",
    "<C-v>jlyj<C-v>jp",
    "<C-v>jlywvep",
    "ywwve3p",
    "yyjV2p",
    "ywwvepu",
    "yywvepu",
    "ywwvep.",
    "ywwvePw.",
    "yyjVp.",
    "yyjVPj.",
    "ywv$p",
    "ywj$vp",
    "vp",
    "VP",
    "dwvep",
    "ddVp",
    "ywwvepgv",
    "yyjVpgv",
    "ywj<C-v>jpgv",
  ],
  "text objects": [
    "viw",
    "vaw",
    "viW",
    "vaW",
    "viwiw",
    "viwaw",
    "vawaw",
    "v3iw",
    "v3aw",
    "vliw",
    "vhiw",
    "vhhaw",
    "vh2iw",
    "Viw",
    "Vliw",
    "<C-v>iw",
    "$viw",
    "$vaw",
    "vis",
    "vas",
    "visis",
    "visas",
    "vasas",
    "v2is",
    "v2as",
    "vlis",
    "vhis",
    "vhas",
    "vh2as",
    "vhhhisis",
    "vip",
    "vap",
    "vipip",
    "vipap",
    "vapap",
    "v2ip",
    "Vip",
    "Vap",
    "jVkip",
    "Gvkap",
    "vjip",
    "vi(",
    "va(",
    "vibib",
    "vabab",
    "vi(i(",
    "v2i(",
    "vi[",
    "va[",
    "vi{",
    "va{",
    "vi{i{",
    "vi{a{",
    "vi<lt>",
    "va<lt>",
    "fxvi(",
    "jf(vi(",
    "jf(lvi(a(",
    "jf(lvli(",
    "jf(lvohi(",
    "jjjf(vi(i(i(",
    "jjf{vi{",
    "jjf{Va{",
    "vit",
    "vat",
    "vitit",
    "vitat",
    "vitatit",
    "v2it",
    "jwvitit",
    "jfbvitit",
    "jfbvititit",
    "jjjvitat",
    "jjjfevlit",
    "jjjfevohit",
    'vi"',
    'va"',
    'vi"i"',
    'va"a"',
    'v2i"',
    'vli"',
    'vha"',
    'f"va"a"',
    'f"lvli"',
    'f"lvlohi"',
    "vi'",
    "va'",
    "vi`",
    "va`",
    "vi`i`",
    'Vi"',
    'vji"',
    "viwd",
    "vawd",
    "vipd",
    "vapy",
    "vi(d",
    "va{d",
    "vitd",
    "viwcx<Esc>w.",
    "viwp",
    "ywwviwp",
    "viwU",
    "vip>",
    "vipJ",
    // Not a text object, but the cursor no longer wants the line end.
    "<C-v>2j$ixd",
    "<C-v>2j$axd",
    "v$ixjd",
  ],
};

/**
 * Macros with a `.`. In Neovim one that repeats `~`, `p`, `P`, `<C-a>` or
 * `<C-x>` ends the macro, and other changes do not. Vim always runs on, so
 * these cases are for the Neovim flavor only.
 */
const DOT_IN_MACROS = [
  "~qaj.q3@a",
  "~qa.jq@a",
  "~qa.jq2@aj@@",
  "3~qaj.q2@a",
  "~qaj2.q2@a",
  "ylpqaj.q3@a",
  "yyPqaj.jq2@a",
  '"bylj"bpqaj.jq2@a',
  'xxx"1pqa.jq2@a',
  'xxx"1pqa.jq2@a..',
  'ylpqa"b.jq2@a',
  "<C-a>qaj.q3@a",
  "<C-a>qa3.jq2@a",
  "<C-x>qaj.q3@a",
  // Typed by hand, and other changes.
  "~j.j.",
  "~qaj.jxq",
  "ylpqaviwp.jq2@a",
  "vl~qaj.q2@a",
  "Vj<C-a>qaj.jq2@a",
  "xqaj.q3@a",
  "Jqaj.q2@a",
  "gJqaj.q2@a",
  "rzqaj.q3@a",
  ">>qaj.q3@a",
  "gUwqaj.q3@a",
  "Dqaj.q3@a",
  "gccqaj.q3@a",
  "A;<Esc>qaj.q3@a",
  // With `Q`, inside another macro, on selected lines, and undone.
  "~qaj.q3Q",
  "~qaj.qqb@ajxq2@b",
  "~qaj.qqbj2@aA;<Esc>q@b",
  "~qa.A;<Esc>qVjj@a",
  "ylpqaj.qVjj@a",
  "~qa.A;<Esc>qVjj@au<C-r>",
  "<C-a>qa.xqVjjQu",
  "~qa.jq2@au",
  "~qa.jq2@auu<C-r>",
  "ylpqa.u<C-r>jq2@au",
];

const UNDO = [
  // The cursor is saved on the line below the first one changed.
  "ckx<Esc>u",
  "ckx<Esc>u<C-r>",
  "cjx<Esc>u",
  "cjx<Esc>u<C-r>",
  "u",
  "<C-r>",
  "ihello<Esc>u",
  "ihello<Esc>u<C-r>",
  "ofoo<Esc>u",
  "Obar<Esc>u",
  "ofoo<Esc>u<C-r>",
  "ia<Esc>ib<Esc>uu",
  "ia<Esc>ib<Esc>2u",
  "ia<Esc>ib<Esc>2u<C-r>",
  "ia<Esc>ib<Esc>2u2<C-r>",
  "ifoo<C-w>bar<Esc>u",
  "ifoo<C-w>bar<Esc>uu",
  "ione<CR>two<Esc>u",
  "jA<BS><BS><BS><BS>x<Esc>u",
  "j0i<BS>x<Esc>u",
  "ix<BS><Esc>u",
  "$ix<Esc>ju",
  "3ofoo<Esc>u",
  "ofoo<Esc>uj",
  "ia<Esc>u<C-r>u",
  "Gofoo<Esc>u",
  "ggOfoo<Esc>u",
  "jjA<CR><Esc>u",
  "A x<C-u>y<Esc>u",
  "A x<C-u>y<Esc>uu",
  "ia<Esc>uib<Esc><C-r>",
  "$ia<Esc>0u",
  // Several undo entries in one change: a counted insert that joins lines.
  "j3Az<C-u><BS>é <Esc>u",
  "j3Az<C-u><BS>é <Esc>uu<C-r><C-r>u",
  "jj2I<BS><BS>x<Esc>u<C-r>",
];

describe("engine matches Neovim", () => {
  for (const [group, keys] of Object.entries(MOTIONS)) {
    describe(group, () => {
      it.concurrent.each(casesFor(keys).map((c) => [caseName(c), c] as const))(
        "%s",
        async (_, c) => {
          await expectSameAsNvim(c);
        },
      );
    });
  }

  describe("insertion", () => {
    it.concurrent.each(casesFor(INSERTS).map((c) => [caseName(c), c] as const))(
      "%s",
      async (_, c) => {
        await expectSameAsNvim(c);
      },
    );
  });

  for (const [name, options] of Object.entries(OPTION_SETS)) {
    describe(`with ${name}`, () => {
      const keys = [...(MOTIONS["basic movement"] ?? []), ...INSERTS];
      it.concurrent.each(
        casesFor(keys, undefined, options).map(
          (c) => [caseName(c), c] as const,
        ),
      )("%s", async (_, c) => {
        await expectSameAsNvim(c);
      });
    });
  }

  for (const [group, keys] of Object.entries(EDITS)) {
    describe(`editing: ${group}`, () => {
      it.concurrent.each(casesFor(keys).map((c) => [caseName(c), c] as const))(
        "%s",
        async (_, c) => {
          await expectSameAsNvim(c);
        },
      );
    });
  }

  for (const [name, options] of Object.entries(OPTION_SETS)) {
    describe(`editing with ${name}`, () => {
      const keys = [
        ...(EDITS.indent ?? []),
        ...(EDITS.replace ?? []),
        ...(EDITS.change ?? []),
      ];
      it.concurrent.each(
        casesFor(keys, undefined, options).map(
          (c) => [caseName(c), c] as const,
        ),
      )("%s", async (_, c) => {
        await expectSameAsNvim(c);
      });
    });
  }

  for (const [group, keys] of Object.entries(VISUAL)) {
    describe(`visual: ${group}`, () => {
      it.concurrent.each(casesFor(keys).map((c) => [caseName(c), c] as const))(
        "%s",
        async (_, c) => {
          await expectSameAsNvim(c);
        },
      );
    });
  }

  for (const [name, options] of Object.entries(OPTION_SETS)) {
    describe(`visual with ${name}`, () => {
      const keys = [
        ...(VISUAL.indent ?? []),
        ...(VISUAL["block insert"] ?? []),
        ...(VISUAL.replace ?? []),
      ];
      it.concurrent.each(
        casesFor(keys, undefined, options).map(
          (c) => [caseName(c), c] as const,
        ),
      )("%s", async (_, c) => {
        await expectSameAsNvim(c);
      });
    });
  }

  describe("counted macros inside a macro with a huge count", () => {
    const lines = ["a".repeat(30), "b".repeat(34), "c".repeat(32)];
    it.concurrent.each([
      "qbxqqa10@bjqgg9999@a",
      "qbxqqa10@bjqgg9999Q",
      "qbxqqa10@bjqgg999@aj@@",
      "qcxqqb3@cqqa3@bjqgg9999@a",
      "qcxqqb3@cqqa3@bA;<Esc>0jqgg9999@a",
      "qbA;<Esc>qqa5@bjqgg9999@a",
    ])("%s", async (keys) => {
      await expectSameAsNvim({ lines, cursor: { line: 0, col: 0 }, keys });
    });
  });

  describe("`.` inside a macro", () => {
    it.concurrent.each(
      casesFor(DOT_IN_MACROS).map((c) => [caseName(c), c] as const),
    )("%s", async (_, c) => {
      await expectSameAsNvim(c);
    });
  });

  describe("undo of macros that break undo themselves", () => {
    const keys = [
      "qaA x<C-u>y<Esc>q@au",
      "qaA x<C-u>y<Esc>q@auu",
      "qaA x<C-w>y<Esc>jq2@au<C-r>",
      "qa3A x<C-w>y<Esc>jq@au",
      "qaA x<C-u>y<Esc>qVj@au",
    ];
    it.concurrent.each(casesFor(keys).map((c) => [caseName(c), c] as const))(
      "%s",
      async (_, c) => {
        const [actual, expected] = await Promise.all([
          engine.run(c),
          nvim.run(c),
        ]);
        // Neovim records a mapped `<C-u>` in a code of its own.
        delete actual.registers.a;
        delete expected.registers.a;
        expect(actual, JSON.stringify(c)).toEqual(expected);
      },
    );
  });

  describe("commenting with a 'commentstring'", () => {
    it.concurrent.each(
      commentCases(EDITS.commenting ?? []).map(
        (c) => [caseName(c), c] as const,
      ),
    )("%s", async (_, c) => {
      await expectSameAsNvim(c);
    });
  });

  // Vim flavor: Vim's option defaults and mappings, and the built-in `%`.
  describe("vim flavor", () => {
    const vim: CaseOptions = { flavor: "vim" };
    const groups: Record<string, readonly string[]> = {
      "line jumps": MOTIONS["line jumps"] ?? [],
      "matching pair": MOTIONS["matching pair"] ?? [],
      "screen and scrolling": MOTIONS["screen and scrolling"] ?? [],
      search: MOTIONS.search ?? [],
      insertion: INSERTS,
      ...Object.fromEntries(
        Object.entries(EDITS).map(([group, keys]) => [
          `editing: ${group}`,
          keys,
        ]),
      ),
      // Vim's `defaults.vim` maps `Q` to `gq`.
      ...Object.fromEntries(
        ["macros", "undo of replayed keys"].map((group) => [
          `editing: ${group}`,
          (EDITS[group] ?? []).filter((k) => !k.includes("Q")),
        ]),
      ),
      "visual: selecting": VISUAL.selecting ?? [],
      "visual: join": VISUAL.join ?? [],
      "undo and redo": UNDO,
    };
    for (const [group, keys] of Object.entries(groups)) {
      describe(group, () => {
        it.concurrent.each(
          casesFor(keys, undefined, vim).map((c) => [caseName(c), c] as const),
        )("%s", async (_, c) => {
          await expectSameAsNvim(c);
        });
      });
    }
  });

  describe("undo and redo", () => {
    it.concurrent.each(casesFor(UNDO).map((c) => [caseName(c), c] as const))(
      "%s",
      async (_, c) => {
        await expectSameAsNvim(c);
      },
    );
  });
});

/** Small, fast, seedable PRNG (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NORMAL_KEYS = [
  ..."hjkl+-wbeWBE0^$;,G%(){}u".split(""),
  "<CR>",
  "ge",
  "gE",
  "g_",
  "gg",
  "<C-r>",
  "<BS>",
  " ",
  ..."HML".split(""),
  "<C-e>",
  "<C-y>",
  "<C-d>",
  "<C-u>",
  "<C-f>",
  "<C-b>",
  "zt",
  "zz",
  "zb",
  "z.",
  "z-",
  "z<CR>",
  "z+",
  "z^",
  "zh",
  "ma",
  "mb",
  "'a",
  "`b",
  "''",
  "``",
  "<C-o>",
  "<Tab>",
  "n",
  "N",
  "*",
  "#",
  "g*",
  "g#",
  "<C-l>",
];
/** The keys that may follow an operator. */
const MOTION_KEYS = NORMAL_KEYS.filter(
  (k) => k !== "u" && k !== "<C-r>" && !k.startsWith("m"),
);
/** Registers macros record into, apart from those yanks use. */
const MACRO_REGISTERS = ["q", "w"];
const VISUAL_MOVES = NORMAL_KEYS.filter(
  (k) => !["u", "<C-r>", "*", "#"].includes(k),
);
const FIND_KEYS = ["f", "F", "t", "T"];
const INSERT_KEYS = ["i", "a", "I", "A", "o", "O"];
const TYPED = [
  ..."abc xyz.(){}é日".split(""),
  "<CR>",
  "<BS>",
  "<C-w>",
  "<C-u>",
  "<Tab>",
  "  ",
  "<C-r>a",
  "<C-r>0",
  "<C-r>-",
  '<C-r>"',
  "<C-r><C-r>1",
];

const OPERATORS = ["d", "c", "y", "g~", "gu", "gU", ">", "<lt>", "gc"];
const OBJECTS = [
  ..."wWsp([{<bBt\"'`".split("").map((c) => (c === "<" ? "<lt>" : c)),
  ")",
  "]",
  "}",
  ">",
].flatMap((c) => [`i${c}`, `a${c}`]);
const EDIT_KEYS = [..."xXDCsSYJpP~.".split(""), "gJ", "<C-a>", "<C-x>", "gcc"];
/**
 * Edits that stay in normal mode, so the `q` after them stops recording,
 * and work in both flavors.
 */
const MACRO_EDITS = EDIT_KEYS.filter(
  (k) => !["C", "s", "S", "gcc"].includes(k),
);

/** Neovim ends a macro after some uses of `.`, where Vim runs on. */
const VIM_MACRO_EDITS = MACRO_EDITS.filter((k) => k !== ".");

/**
 * Neovim counts bytes when it copies the text typed in a block to its other
 * lines, and cuts characters in two when `<BS>` deleted some. So only ASCII.
 */
const VISUAL_TYPED = TYPED.filter((key) => /^[\x20-\x7e]+$/.test(key));

const VISUAL_OPERATIONS = [
  ..."dxXDcsCSRyYuU~JpP<>IA".split("").map((c) => (c === "<" ? "<lt>" : c)),
  "gu",
  "gU",
  "g~",
  "gJ",
  "<C-a>",
  "<C-x>",
  "g<C-a>",
  "g<C-x>",
  "gc",
];
/** Registers to name before an operator, a put or a shorthand. */
const REGISTERS = ["a", "b", "A", "B", "_", "0", "1", "-", '"'];

/** The operations that end in insert mode. */
const VISUAL_INSERTS = new Set([..."csCSRIA".split("")]);

/**
 * Random keys that start Visual mode, change the selection and use it. A `%`
 * without a match may go to where the last jump started, which the engine
 * does not track, so `jumped` leaves `%` out.
 */
function visualKeys(
  next: () => number,
  pick: <T>(items: readonly T[]) => T,
  char: () => string,
  chars: readonly string[],
  jumped: boolean,
  vim: boolean,
): string {
  const modes = ["v", "V", "<C-v>"];
  let mode = pick([...modes, "<C-v>"]);
  let keys = mode;
  // `gv` and text objects may select in another mode.
  if (next() < 0.2) keys += "gv";
  let modeKnown = keys === mode;
  const moves = Math.floor(next() * 4);
  let afterFind = false;
  for (let n = 0; n < moves; n++) {
    const roll = next();
    const counted = next() < 0.2;
    if (counted) keys += String(1 + Math.floor(next() * 3));
    if (roll < 0.1) keys += pick(["o", "O"]);
    else if (roll < 0.15) {
      // The same mode key again would end Visual mode.
      if (modeKnown) mode = pick(modes.filter((m) => m !== mode));
      keys += modeKnown ? mode : "gv";
    } else if (roll < 0.3) {
      keys += pick(OBJECTS);
      modeKnown = false;
    } else if (roll < 0.4) keys += pick(FIND_KEYS) + char();
    else {
      // Neovim's Visual `*` and `#` may search for text over several lines,
      // which the engine does not support.
      let key =
        next() < 0.1 ? searchKeys(next, pick, chars) : pick(VISUAL_MOVES);
      if (key === "%" && (afterFind || (jumped && !counted))) key = "w";
      if (key === "0" && counted) key = "w";
      keys += key;
      jumped ||= /[G(){}%]|gg/.test(key);
    }
    afterFind = roll >= 0.3 && roll < 0.4;
  }
  if (next() < 0.1) return keys + "<Esc>";
  if (next() < 0.1) keys += String(2 + Math.floor(next() * 2));
  // Batched input expands a `%` right after `r{char}` as a Visual mode
  // mapping, so move in between.
  if (next() < 0.1)
    return keys + "r" + (next() < 0.2 ? pick(["<CR>", "<Tab>"]) : char()) + "l";
  let operation = pick(VISUAL_OPERATIONS);
  // Vim has no `gc`, and a failed find would flush the mapping.
  if (operation === "gc" && (vim || afterFind)) operation = "y";
  if (next() < 0.2) keys += '"' + pick(REGISTERS);
  keys += operation;
  if (VISUAL_INSERTS.has(operation)) {
    const typed = Math.floor(next() * 4);
    for (let t = 0; t < typed; t++) keys += pick(VISUAL_TYPED);
    keys += "<Esc>";
  }
  return keys;
}

/**
 * A search for one to three letters or digits from the text, sometimes with
 * an offset. Other characters could make patterns the engine does not
 * support.
 */
function searchKeys(
  next: () => number,
  pick: <T>(items: readonly T[]) => T,
  chars: readonly string[],
): string {
  const letters = chars.filter((c) => /^[a-zA-Z0-9]$/.test(c));
  const dir = next() < 0.7 ? "/" : "?";
  let keys = dir;
  const length = 1 + Math.floor(next() * 3);
  for (let n = 0; n < length; n++)
    keys += letters.length > 0 ? pick(letters) : "e";
  if (next() < 0.2) keys += dir + pick(["e", "s+1", "b-1", "e-1", "+1", "-"]);
  return keys + "<CR>";
}

/** A random command sequence that sticks to what the engine supports. */
function randomKeys(
  next: () => number,
  lines: readonly string[],
  visual: boolean,
  vim: boolean,
): string {
  const pick = <T>(items: readonly T[]): T =>
    items[Math.floor(next() * items.length)] as T;
  const chars = Array.from(lines.join(""));
  const char = (): string => {
    const target = chars.length > 0 ? pick(chars) : "x";
    return target === "<" ? "<lt>" : target === "\t" ? "<Tab>" : target;
  };
  let keys = "";
  let afterFind = false;
  const commands = 1 + Math.floor(next() * 8);
  for (let n = 0; n < commands; n++) {
    if (visual && next() < 0.5) {
      keys += visualKeys(
        next,
        pick,
        char,
        chars,
        /[G(){}%]|gg/.test(keys),
        vim,
      );
      afterFind = false;
      continue;
    }
    const counted = next() < 0.3;
    if (counted) keys += String(1 + Math.floor(next() * 4));
    const roll = next();
    if (roll < 0.05) {
      keys += searchKeys(next, pick, chars);
      afterFind = false;
    } else if (roll < 0.08) {
      // Record a few commands, or run a recording. A recording never runs
      // a register, so a macro cannot run itself forever.
      if (next() < 0.5) {
        keys += "q" + pick(MACRO_REGISTERS);
        const recorded = 1 + Math.floor(next() * 3);
        for (let r = 0; r < recorded; r++)
          keys +=
            next() < 0.3
              ? pick(vim ? VIM_MACRO_EDITS : MACRO_EDITS)
              : pick(MOTION_KEYS);
        keys += "q";
      } else {
        keys += pick([...MACRO_REGISTERS.map((r) => "@" + r), "@@", "Q"]);
      }
      afterFind = false;
    } else if (roll < 0.55) {
      let key = pick(NORMAL_KEYS);
      // After a count, `0` would extend the count instead of moving.
      while (counted && key === "0") key = pick(NORMAL_KEYS);
      // A failed find right before a mapping (`%`, `<C-l>`) differs only for
      // batched input; see the note in nvim-driver.ts.
      while (afterFind && ((!counted && key === "%") || key === "<C-l>"))
        key = pick(NORMAL_KEYS);
      keys += key;
      afterFind = false;
    } else if (roll < 0.65) {
      const target = chars.length > 0 ? pick(chars) : "x";
      keys +=
        pick(FIND_KEYS) +
        (target === "<" ? "<lt>" : target === "\t" ? "<Tab>" : target);
      afterFind = true;
    } else if (roll < 0.85) {
      // An operator with a motion, a text object or itself (`dd`).
      let op = pick(OPERATORS);
      // Vim has no `gc`, and a failed find would flush the mapping.
      if (op === "gc" && (vim || afterFind)) op = "d";
      if (next() < 0.2) keys += '"' + pick(REGISTERS);
      keys += op;
      const kind = next();
      if (kind < 0.05) {
        keys += searchKeys(next, pick, chars);
      } else if (kind < 0.4) {
        // `m` cancels an operator, and the mark name would run as a command.
        let key = pick(MOTION_KEYS);
        while (afterFind && key === "%") key = "w";
        keys += key;
      } else if (kind < 0.8) {
        // Neovim's `gc` text object, for the commented lines.
        keys += next() < 0.1 && !vim ? "gc" : pick(OBJECTS);
      } else {
        // Neovim maps `gcc`, but `gcgc` is the text object.
        keys += op === "gc" ? "c" : op;
      }
      afterFind = false;
      if (op === "c") {
        const typed = Math.floor(next() * 4);
        for (let t = 0; t < typed; t++) keys += pick(TYPED);
        keys += "<Esc>";
      }
    } else if (roll < 0.92) {
      // `Y` is a mapping, which a failed find before it would flush.
      let key = pick(EDIT_KEYS);
      while (afterFind && (key === "Y" || key === "gcc")) key = "x";
      if (vim && key === "gcc") key = "x";
      if (next() < 0.3) keys += '"' + pick(REGISTERS);
      keys += key;
      if (key === "C" || key === "s" || key === "S") keys += "ab<Esc>";
      afterFind = false;
    } else if (roll < 0.95) {
      const target = chars.length > 0 ? pick(chars) : "x";
      keys +=
        "r" +
        (next() < 0.2
          ? pick(["<CR>", "<Tab>"])
          : target === "<"
            ? "<lt>"
            : target === "\t"
              ? "<Tab>"
              : target);
      afterFind = false;
    } else {
      afterFind = false;
      keys += next() < 0.2 ? "R" : pick(INSERT_KEYS);
      const typed = Math.floor(next() * 6);
      for (let t = 0; t < typed; t++) keys += pick(TYPED);
      // Usually leave insert mode; sometimes end the case inside it.
      if (n < commands - 1 || next() < 0.8) keys += "<Esc>";
      else break;
    }
  }
  return keys;
}

/** Commands that page the window. */
const PAGING = /<C-[fbdu]>/;
/** A window wider than any line random keys can make. */
const NO_WRAP_COLUMNS = 10000;

describe("engine matches Neovim on random input", () => {
  const seed = Number(process.env.FUZZ_SEED ?? 20261214);
  const runs = Number(process.env.FUZZ_RUNS ?? 300);
  const names = Object.keys(TEXTS);
  const randomCase = (next: () => number, visual: boolean): EditorCase => {
    const name = names[Math.floor(next() * names.length)] ?? "go";
    const lines = text(name);
    const line = Math.floor(next() * lines.length);
    const chars = Array.from(lines[line] ?? "");
    const col = chars
      .slice(0, Math.floor(next() * Math.max(chars.length, 1)))
      .join("").length;
    const indent = [undefined, ...Object.values(OPTION_SETS)][
      Math.floor(next() * 3)
    ];
    const flavor = next() < 0.3 ? ({ flavor: "vim" } as const) : undefined;
    const commentstring = COMMENTSTRINGS[name];
    const keys = randomKeys(next, lines, visual, flavor !== undefined);
    // Neovim pages through wrapped lines by screen rows, which the engine
    // does not model (see `screen.ts`): with paging, no line may wrap.
    const wide = PAGING.test(keys) ? { columns: NO_WRAP_COLUMNS } : undefined;
    const options =
      indent || flavor || commentstring || wide
        ? {
            ...indent,
            ...flavor,
            ...(commentstring && { commentstring }),
            ...wide,
          }
        : undefined;
    return {
      lines: [...lines],
      cursor: { line, col },
      keys,
      ...(options && { options }),
    };
  };
  for (const [name, visual] of [
    ["normal mode", false],
    ["visual mode", true],
  ] as const) {
    const next = random(seed);
    const cases = Array.from({ length: runs }, () => randomCase(next, visual));
    it.concurrent.each(
      cases.map((c, n) => [`#${n} ${caseName(c)}`, c] as const),
    )(`${name}, seed ${seed}: %s`, async (_, c) => {
      await expectSameAsNvim(c);
    });
  }
});
