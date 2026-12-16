/**
 * Differential tests: every case runs through the vim engine and through a
 * real headless Neovim, and the resulting buffer, cursor and mode must match.
 */
import { describe, expect, it } from "vitest";
import { TEXTS, text } from "./corpus";
import type { EditorCase, IndentOptions, Position } from "./editor-driver";
import { createEngineDriver } from "./engine-driver";
import { createNvimDriver } from "./nvim-driver";

const engine = createEngineDriver();
const nvim = createNvimDriver();

async function expectSameAsNvim(testCase: EditorCase): Promise<void> {
  const [actual, expected] = await Promise.all([
    engine.run(testCase),
    nvim.run(testCase),
  ]);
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
const OPTION_SETS: Readonly<Record<string, IndentOptions>> = {
  "et sw=4": { tabstop: 4, shiftwidth: 4, expandtab: true },
  "noet sw=4": { tabstop: 8, shiftwidth: 4, expandtab: false },
};

function casesFor(
  keyLists: readonly string[],
  names = Object.keys(TEXTS),
  options?: IndentOptions,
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
  const options = Object.entries(OPTION_SETS).find(
    ([, o]) => o === c.options,
  )?.[0];
  return `${name ?? "text"}${options ? ` (${options})` : ""} @${c.cursor.line}:${c.cursor.col} ${JSON.stringify(c.keys)}`;
}

const MOTIONS: Record<string, string[]> = {
  "basic movement": [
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

const UNDO = [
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
];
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
];

const OPERATORS = ["d", "c", "y", "g~", "gu", "gU", ">", "<lt>"];
const OBJECTS = [
  ..."wWsp([{<bBt\"'`".split("").map((c) => (c === "<" ? "<lt>" : c)),
  ")",
  "]",
  "}",
  ">",
].flatMap((c) => [`i${c}`, `a${c}`]);
const EDIT_KEYS = [..."xXDCsSYJpP~.".split(""), "gJ", "<C-a>", "<C-x>"];

/** A random command sequence that sticks to what the engine supports. */
function randomKeys(next: () => number, lines: readonly string[]): string {
  const pick = <T>(items: readonly T[]): T =>
    items[Math.floor(next() * items.length)] as T;
  const chars = Array.from(lines.join(""));
  let keys = "";
  let afterFind = false;
  const commands = 1 + Math.floor(next() * 8);
  for (let n = 0; n < commands; n++) {
    const counted = next() < 0.3;
    if (counted) keys += String(1 + Math.floor(next() * 4));
    const roll = next();
    if (roll < 0.55) {
      let key = pick(NORMAL_KEYS);
      // After a count, `0` would extend the count instead of moving.
      while (counted && key === "0") key = pick(NORMAL_KEYS);
      // A failed find right before `%` differs only for batched input; see
      // the note in nvim-driver.ts.
      while (afterFind && !counted && key === "%") key = pick(NORMAL_KEYS);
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
      const op = pick(OPERATORS);
      keys += op;
      const kind = next();
      if (kind < 0.4) {
        let key = pick(NORMAL_KEYS.filter((k) => k !== "u" && k !== "<C-r>"));
        while (afterFind && key === "%") key = "w";
        keys += key;
      } else if (kind < 0.8) {
        keys += pick(OBJECTS);
      } else {
        keys += op;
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
      while (afterFind && key === "Y") key = "x";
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

describe("engine matches Neovim on random input", () => {
  const seed = Number(process.env.FUZZ_SEED ?? 20261214);
  const runs = Number(process.env.FUZZ_RUNS ?? 300);
  const next = random(seed);
  const names = Object.keys(TEXTS);
  const cases: EditorCase[] = [];
  for (let n = 0; n < runs; n++) {
    const lines = text(names[Math.floor(next() * names.length)] ?? "go");
    const line = Math.floor(next() * lines.length);
    const chars = Array.from(lines[line] ?? "");
    const col = chars
      .slice(0, Math.floor(next() * Math.max(chars.length, 1)))
      .join("").length;
    const options = [undefined, ...Object.values(OPTION_SETS)][
      Math.floor(next() * 3)
    ];
    cases.push({
      lines: [...lines],
      cursor: { line, col },
      keys: randomKeys(next, lines),
      ...(options && { options }),
    });
  }
  it.concurrent.each(cases.map((c, n) => [`#${n} ${caseName(c)}`, c] as const))(
    `seed ${seed}: %s`,
    async (_, c) => {
      await expectSameAsNvim(c);
    },
  );
});
