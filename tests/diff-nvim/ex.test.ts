/**
 * Differential tests of ex commands, `&` and the `:` command line. See
 * `engine.test.ts` for how they work.
 *
 * What the engine leaves out on purpose has no cases: confirming each match
 * (`:s///c`), expressions (`\=`), patterns over several lines, and swapping a
 * backwards range.
 */
import { describe, it } from "vitest";
import {
  OPTION_SETS,
  caseName,
  cursors,
  expectSameAsNvim,
  random,
} from "./cases";
import { text } from "./corpus";
import type { CaseOptions, EditorCase } from "./editor-driver";

/** Repeated words, indents, blank lines and characters of several bytes. */
const LIST = [
  "foo bar foo baz",
  "",
  "  foo = a, b, c",
  "\tbar foo",
  "Foo FOO foo/bar",
  "café é foo é",
  "日本 foo 本",
  "a\\b & c~d",
  "last foo",
];

const COMMANDS: Record<string, string[]> = {
  substitute: [
    ":s/foo/xy<CR>",
    ":s/foo/xy/<CR>",
    ":s/foo/xy/g<CR>",
    ":s/foo<CR>",
    ":s/foo/<CR>",
    ":s/o//g<CR>",
    ":%s/foo/xy<CR>",
    ":%s/foo/xy/g<CR>",
    ":%s/foo//g<CR>",
    ":%s/a/&&/g<CR>",
    ":%s/a/\\&/g<CR>",
    ":%s/\\(a\\)\\(.\\)/\\2\\1/g<CR>",
    ":%s/\\v(\\w+) (\\w+)/\\2 \\1/<CR>",
    ":%s/\\w\\+/\\u&/g<CR>",
    ":%s/\\w\\+/\\U&\\E!/<CR>",
    ":%s/\\w\\+/\\U\\l&/<CR>",
    ":%s/\\(\\w\\)\\(\\w*\\)/\\u\\1\\L\\2\\e-/g<CR>",
    ":%s/ /\\r/<CR>",
    ":%s/ /\\r/g<CR>",
    ":%s/ /\\r  /g<CR>u",
    ":%s/$/;/<CR>",
    ":%s/^/> /<CR>",
    ":%s/^\\s*//<CR>",
    ":%s/\\s\\+$//e<CR>",
    ":%s/x*/-/g<CR>",
    ":%s/a*/-/g<CR>",
    ":%s/\\<lt>//g<CR>",
    ":%s/\\<lt>/_/g<CR>",
    ":%s/.\\zs/ /g<CR>",
    ":%s/o\\zsa/0/g<CR>",
    ":%s#/#\\\\#g<CR>",
    ":s,a,b,<CR>",
    ":s+a+b\\+c+<CR>",
    ":%s/a\\/b/x/e<CR>",
    ":%s/foo/a\\tb/<CR>",
    ":%s/foo/a\\\\b/<CR>",
    ":%s/foo/a\\nb/<CR>",
    ":%s/foo/xy/n<CR>",
    ":%s/foo/xy/gn<CR>",
    ":%s/FOO/x/i<CR>",
    ":%s/FOO/x/I<CR>",
    ":%s/foo/x/gi<CR>",
    ":%s/foo/x/ge<CR>j",
    ":s/nothere/x<CR>",
    ":s/nothere/x/e<CR>",
    ":%s/\\cFOO/x<CR>",
    ":substitute/a/b/<CR>",
    ":su/a/b<CR>",
    ":s /a/b<CR>",
    ":s/a/b/ 2<CR>",
    ":s/a/b/g3<CR>",
    ":s/a/b/99<CR>",
    ":s/a/b/0<CR>",
    ":s/a/b/x<CR>",
    ':s/a/b/ "note<CR>',
    ":s/a/b/|s/b/c/<CR>",
    ":s/a/b/g | s/b/cd/<CR>",
    ":s/nothere/b/|s/a/c/<CR>",
    ":s/nothere/b/e|s/a/c/<CR>",
    ":s/a/b|c/<CR>",
    ":sfoo<CR>",
    ":s/a\\(b/x<CR>",
    ":%s/foo/é/g<CR>",
    ":%s/é/ee/g<CR>",
    ":%s/本/x/<CR>",
  ],
  "repeated substitute": [
    ":s<CR>",
    ":&&<CR>",
    "&",
    ":s/a/b<CR>j&",
    ":s/a/b<CR>:s<CR>",
    ":s/a/b/g<CR>j&",
    ":s/a/b/g<CR>j&&",
    ":s/a/b/g<CR>j:s<CR>",
    ":s/a/b/g<CR>j:&&<CR>",
    ":s/a/b/g<CR>j:&g<CR>",
    ":s/a/b/g<CR>j:&<CR>",
    ":s/a/b/i<CR>j:&&g<CR>",
    ":s/a/b/<CR>:%&&<CR>",
    ":s/a/b/<CR>:%&g<CR>",
    ":s/a/b/<CR>:%s<CR>",
    ":s/a/b/<CR>:%sg<CR>",
    ":s/a/b/<CR>:sgi<CR>",
    ":s/a/b/<CR>:%s//c/g<CR>",
    ":s/a/b/<CR>:%s/o/~x/g<CR>",
    ":s/a/b/<CR>:%s/o/\\~/<CR>",
    ":s/a/b/<CR>:%s/o/~/<CR>:%s/e/~~/<CR>",
    ":s/a/b<CR>/o<CR>:s//x<CR>",
    ":s/a/b<CR>/o<CR>:%s//x<CR>",
    ":s/a/b<CR>/o<CR>:%&r<CR>",
    ":s/a/b<CR>/o<CR>:%&&<CR>",
    ":s/a/b<CR>/o<CR>:%~<CR>",
    ":s/a/b<CR>/o<CR>:%~g<CR>",
    ":s/a/b<CR>/o<CR>:%s\\/x<CR>",
    ":s/a/b<CR>/o<CR>:%s\\&x<CR>",
    ":s/a/b<CR>/o<CR>:%s\\/x/g<CR>",
    ":s/a/b<CR>/o<CR>:%s\\&x&g<CR>",
    ":s/a/b<CR>3&",
    ":s/a/b<CR>gg2&",
    ":s/a/b<CR>u",
    ":s/a/b<CR>n",
    ":s/a/b<CR>N",
    ":s/a/b<CR>/<CR>",
    ":s/a/b<CR>/o<CR>nn",
    ":s/a/b<CR>/o<CR>:%s/e/x<CR>n",
    ":%s/a/b/n<CR>n",
    "$:s/a/b<CR>j",
    "$:s/a/b<CR>$:s<CR>j",
    "$:s/a/b<CR>$&j",
    "x:s/a/b<CR>.",
    ":s/a/b<CR>dw.",
  ],
  ranges: [
    ":1d<CR>",
    ":$d<CR>",
    ":.d<CR>",
    ":2,3d<CR>",
    ":.,+2d<CR>",
    ":-1,.d<CR>",
    ":-,+d<CR>",
    ":+d<CR>",
    ":--d<CR>",
    ":+2-1d<CR>",
    ":%d<CR>",
    ":0d<CR>",
    ":0,1d<CR>",
    ":99d<CR>",
    ":1,99d<CR>",
    ":,$d<CR>",
    ":1,d<CR>",
    ":,d<CR>",
    ":2;+1d<CR>",
    ":2;3;4d<CR>",
    ":1,2,3d<CR>",
    ":$-1,$d<CR>",
    ":/foo/d<CR>",
    ":/a/d<CR>",
    ":?a?d<CR>",
    ":/a/+1d<CR>",
    ":/a/;/e/d<CR>",
    ":/a/,$d<CR>",
    ":/nothere/d<CR>",
    ":/a<CR>",
    ":?a<CR>",
    ":/a//e/d<CR>",
    "/a<CR>:\\/d<CR>",
    "/a<CR>:\\?d<CR>",
    ":s/a/b<CR>:\\&d<CR>",
    ":\\/d<CR>",
    ":\\xd<CR>",
    "majj:'a,.d<CR>",
    ":'ad<CR>",
    ":'<lt>,'>d<CR>",
    "Vj:d<CR>",
    "Vj:<C-u>d<CR>",
    "vjw:d<CR>",
    "<C-v>jl:s/a/x/g<CR>",
    "Vj:s/a/x/g<CR>",
    "Vj<Esc>gg:*d<CR>",
    "3:d<CR>",
    "1:d<CR>",
    "2:<BS>1d<CR>",
    "Vj3:d<CR>",
    ":3<CR>",
    ":$<CR>",
    ":0<CR>",
    ":99<CR>",
    ":-1<CR>",
    ":+2<CR>",
    ":1,3<CR>",
    ":%<CR>",
    ":-9<CR>",
    ":3|d<CR>",
    ":<CR>",
    ":|<CR>",
    "::2d<CR>",
    ": 2 d<CR>",
    ": 2 , 3 d<CR>",
    ":2:d<CR>",
    ':"d<CR>',
    ':2"d<CR>',
    ":2,xd<CR>",
    ":nothing<CR>",
    ":''<CR>",
    "G:''d<CR>",
  ],
  delete: [
    ":d<CR>",
    ":delete<CR>",
    ":del<CR>",
    ":d<CR>p",
    ":d a<CR>",
    ":da<CR>",
    ":d A<CR>",
    '"add:d A<CR>',
    ":d _<CR>",
    ":d 2<CR>",
    ":d2<CR>",
    ":d a 2<CR>",
    ":d a2<CR>",
    ":2,3d 2<CR>",
    ":d 0<CR>",
    ":d 99<CR>",
    ":d|d<CR>",
    ":d | d<CR>",
    ":d x y<CR>",
    ':d "note<CR>',
    ":d!<CR>",
    ":d<CR>u",
    ":d<CR>.",
    ":%d<CR>u",
    ":d<CR>:d<CR>u",
    ":d|d<CR>u",
    ":dl<CR>",
    ":dp<CR>",
    "w:d<CR>k",
    "$:d<CR>j",
  ],
  "move and copy": [
    ":m0<CR>",
    ":m 0<CR>",
    ":m$<CR>",
    ":m+1<CR>",
    ":m+<CR>",
    ":m-2<CR>",
    ":m--<CR>",
    ":m.<CR>",
    ":m-1<CR>",
    ":m<CR>",
    ":m99<CR>",
    ":move 1<CR>",
    ":mov 1<CR>",
    ":mo1<CR>",
    ":1,2m$<CR>",
    ":2,3m0<CR>",
    ":1,3m1<CR>",
    ":1,3m2<CR>",
    ":1,3m3<CR>",
    ":1,2m-1<CR>",
    ":2m1<CR>",
    ":1m/a/<CR>",
    ":m0|m$<CR>",
    ":m0<CR>u",
    ":m$<CR>u",
    ":m$<CR>u<C-r>",
    ":1,2m$<CR>u",
    ":1,2m$<CR>``",
    "majmbjmcggVj<Esc>:1m$<CR>",
    "majmbjmcgg:2m0<CR>",
    "majmbjmcgg:1,2m3<CR>gv",
    "majmbjmcG:$m0<CR>`a",
    ":m x<CR>",
    ":m 1 x<CR>",
    ":t.<CR>",
    ":t0<CR>",
    ":t$<CR>",
    ":t-1<CR>",
    ":t+<CR>",
    ":t<CR>",
    ":co.<CR>",
    ":copy .<CR>",
    ":cop.<CR>",
    ":c.<CR>",
    ":1,2t.<CR>",
    ":1,2t$<CR>",
    ":1,3t2<CR>",
    ":%t$<CR>",
    ":%t0<CR>",
    ":-1t.<CR>",
    ":+1t.<CR>",
    ":t.<CR>u",
    ":t0<CR>u<C-r>",
    ":t.|t.<CR>",
    "majmbgg:1t.<CR>`a",
    ":t.<CR>``",
  ],
  shift: [
    ":><CR>",
    ":>><CR>",
    ":>>><CR>",
    ":> ><CR>",
    ":> 2<CR>",
    ":>2<CR>",
    ":>>2<CR>",
    ":%><CR>",
    ":2,3><CR>",
    ":.,+1><CR>",
    ":><CR>u",
    ":><CR>.",
    ":><CR>:<lt><CR>",
    ":<lt><CR>",
    ":<lt><lt><CR>",
    ":%<lt><CR>",
    ":%<lt><lt><lt><CR>u",
    ":> x<CR>",
    ":>|><CR>",
    "Vj:><CR>",
    "Vj:><CR>gv",
    "$:><CR>j",
  ],
  global: [
    ":g/foo/d<CR>",
    ":g/a/d<CR>",
    ":g/a/d<CR>u",
    ":g/a/d<CR>``",
    ":g!/a/d<CR>",
    ":v/a/d<CR>",
    ":v/a/d<CR>p",
    ":vglobal/a/d<CR>",
    ":global/a/d<CR>",
    ":g /a/d<CR>",
    ":g#a#d<CR>",
    ":g/./d<CR>",
    ":g/^$/d<CR>",
    ":g/^\\s*$/d<CR>",
    ":v/./d<CR>",
    ":2,4g/a/d<CR>",
    ":.g/a/d<CR>",
    ":g/a/s/a/b/<CR>",
    ":g/a/s/a/b/g<CR>",
    ":g/a/s//b/g<CR>",
    ":g/a/s/e/b/g<CR>",
    ":g/a/s/nothere/b/<CR>",
    ":g/a/s/ /\\r/g<CR>",
    ":g/a/s/ /\\r/g<CR>u",
    ":g/a/m0<CR>",
    ":g/a/m$<CR>",
    ":g/^/m0<CR>",
    ":g/^/m0<CR>u",
    ":g/a/t.<CR>",
    ":g/a/t0<CR>",
    ":g/a/><CR>",
    ":g/a/>><CR>",
    ":g/a/d|d<CR>",
    ":g/a/.,+1d<CR>",
    ":g/a/+1d<CR>",
    ":g/a/-1d<CR>",
    ":g/a/+d<CR>",
    ":g/a/$d<CR>",
    ":g/a/d A<CR>",
    ":g/a/normal A;<CR>",
    ":g/a/norm A;<CR>u",
    ":g/a/norm x<CR>",
    ":g/a/norm dw<CR>",
    ":g/a/norm Oabc<CR>",
    ":g/a/norm oabc<CR>",
    ":g/a/norm! J<CR>",
    ":g/a/g/e/d<CR>",
    ":g/a/v/e/d<CR>",
    ":g/a/1,2g/e/d<CR>",
    ":g/a/xyz<CR>",
    ":g/a/99d<CR>",
    ":g/a<CR>",
    ":g/a/<CR>",
    ":g/a/p<CR>",
    ":g//d<CR>",
    ":g<CR>",
    ":g/nothere/d<CR>",
    ":v/x*/d<CR>",
    ":gaxa<CR>",
    ":g/a\\(/d<CR>",
    ":s/a/b<CR>:g//d<CR>",
    "/a<CR>:g//d<CR>",
    ":g/a/s//b<CR>n",
    ":g/a/d<CR>:%s//x/g<CR>",
    ":g/a/d|s/e/x/<CR>",
    "/a<CR>:s/e/f/<CR>:g\\/d<CR>",
    "/a<CR>:s/e/f/<CR>:g\\&d<CR>",
    ":g/a/k<CR>",
    ":g/a/norm ma<CR>",
    ":g/a/norm @@<CR>",
    ":g/a/norm /e<CR>",
    ":g/a/2<CR>",
    ":g/a/-2<CR>",
  ],
  normal: [
    ":norm x<CR>",
    ":normal x<CR>",
    ":norm! x<CR>",
    ":normx<CR>",
    ":norm$x<CR>",
    ":norm 3x<CR>",
    ":norm A;<CR>",
    ":norm A;<CR>u",
    ":norm A;<CR>.",
    ":norm dd<CR>",
    ":norm jx<CR>",
    ":%norm A;<CR>",
    ":%norm A;<CR>u",
    ":%norm I# <CR>",
    ":%norm x<CR>",
    ":%norm dd<CR>",
    ":%norm wx<CR>",
    ":%norm wwdw<CR>",
    ":%norm fax<CR>",
    ":%norm 0ea!<CR>",
    ":%norm J<CR>",
    ":%norm yyp<CR>",
    ":%norm oab<CR>",
    ":2,3norm x<CR>",
    ":.,+1norm A,<CR>",
    ":99norm x<CR>",
    ":%norm d<CR>",
    ":%norm 2<CR>x",
    ':%norm "a<CR>',
    ":%norm vex<CR>",
    ":%norm vj<CR>",
    ":%norm Vd<CR>",
    ":norm A|x<CR>",
    ":norm<CR>",
    ":norm <CR>",
    ":norm  x<CR>",
    ":nor x<CR>",
    ":%norm uA;<CR>",
    ":%norm A;<C-v><Esc>x<CR>",
    ":%norm A;<C-v><Esc>I-<CR>",
    ":norm :d<CR>",
    ":norm :d<C-v><CR>x<CR>",
    ":norm /a<CR>",
    ":norm /a<C-v><CR>x<CR>",
    "xj:norm .<CR>",
    "A;<Esc>:%norm .<CR>",
    "qaA;<Esc>q:%norm @a<CR>",
    "qaA;<Esc>q:%norm 2@a<CR>",
    "qaA;<Esc>jq:norm @ax<CR>",
    "Vj:norm A;<CR>",
    "Vj:norm A;<CR>gv",
    "$:norm x<CR>j",
    ":norm ix<CR>",
    ":norm Rab<CR>",
    ":%norm! >><CR>",
  ],
  "command line": [
    ":",
    ":s/a/b",
    ":s/a",
    ":s/a/",
    ":s/",
    ":s",
    ":%s/a",
    ":%s/a/b/g",
    ":%s/nothere",
    ":%s/a\\|",
    ":%s//",
    "/a<CR>:%s//",
    "/a<CR>:%s//x",
    ":2,3s/a",
    ":2,3s/e/x",
    ":$s/a",
    ":99s/a",
    ":3,1s/a",
    ":g/a",
    ":g/a/d",
    ":g!/a",
    ":v/a",
    ":g/",
    ":g",
    ":2,3g/e",
    ":%s#a/b",
    ":s#e#x",
    ":d",
    ":%d a",
    ":2,3",
    ":/a",
    "3:",
    "1:",
    "Vj:",
    "vj:",
    "<C-v>j:",
    "vw:<Esc>",
    "vjl:<Esc>",
    "Vj:<Esc>",
    "<C-v>jl:<Esc>x",
    "<C-v>jl:<C-u><BS>gv",
    "vjo:<Esc>",
    ":<Esc>",
    ":d<Esc>",
    ":<BS>",
    ":a<BS><BS>x",
    ":d<C-u>",
    ":foo bar<C-w>",
    "yw:<C-r>0",
    "yy:<C-r>0",
    "/a<CR>:<C-r>/",
    ":s/a/b<CR>:<C-r>/",
    "qa:d<CR>q",
    "qa:s/a/b<CR>jq@a",
    "qa:d<CR>q2@a",
    "d:$<CR>",
    "d:3<CR>",
    "d:+1<CR>u",
    "d:/a<CR>",
    "d:<Esc>x",
    "d:xyz<CR>x",
    "y:/e/<CR>",
    "d:$<CR>gg.",
    "c:$<CR>x<Esc>",
    "V:s/a/x<CR>gvd",
    "vj&",
    ":s/a/b<CR>Vj&",
    ":p<CR>",
    ":2p<CR>",
    ":2,3p<CR>",
    ":pr<CR>",
    ":print<CR>",
    ":p 2<CR>",
    "/a<CR>:noh<CR>",
    "/a<CR>:nohlsearch<CR>",
    "/a<CR>:noh|d<CR>",
    "/a<CR>:noh<CR>n",
    ":2noh<CR>",
    ":noh x<CR>",
    ":d p<CR>",
    ":> p<CR>",
    ":> l #<CR>",
  ],
};

const vim: CaseOptions = { flavor: "vim" };

function casesFor(keyLists: readonly string[], options?: CaseOptions) {
  return [LIST, text("go"), text("numbers"), text("blank")].flatMap((lines) =>
    cursors(lines).flatMap((cursor) =>
      keyLists.map((keys): readonly [string, EditorCase] => {
        const c = {
          lines: [...lines],
          cursor,
          keys,
          ...(options && { options }),
        };
        return [caseName(c), c];
      }),
    ),
  );
}

describe("ex commands match Neovim", () => {
  for (const [group, keys] of Object.entries(COMMANDS)) {
    describe(group, () => {
      it.concurrent.each(casesFor(keys))("%s", async (_, c) => {
        await expectSameAsNvim(c);
      });
    });
  }

  for (const [name, options] of Object.entries(OPTION_SETS)) {
    describe(`shift with ${name}`, () => {
      const keys = COMMANDS.shift ?? [];
      it.concurrent.each(casesFor(keys, options))("%s", async (_, c) => {
        await expectSameAsNvim(c);
      });
    });
  }

  describe("vim flavor", () => {
    const groups = ["repeated substitute", "shift", "delete", "command line"];
    const keys = groups.flatMap((group) => COMMANDS[group] ?? []);
    it.concurrent.each(casesFor(keys, vim))("%s", async (_, c) => {
      await expectSameAsNvim(c);
    });
  });
});

/** Picks one of `items`. */
function pick<T>(next: () => number, items: readonly [T, ...T[]]): T {
  return items[Math.floor(next() * items.length)] ?? items[0];
}

/**
 * A range that never runs backwards, which Neovim would ask about. After `;`
 * Neovim's cursor can be inside a character of several bytes, which the
 * engine does not model.
 */
function randomRange(next: () => number): string {
  return pick(next, [
    ...["", "", "", "%", ".", "$", "1", "2", "+", "-", "3", "1,2", "2,3"],
    ...[".,$", "1,.", ".,+", "-,.", ",+2", "/e/", "?a?", "0"],
  ] as [string, ...string[]]);
}

function randomPattern(next: () => number): string {
  return pick(next, [
    ...["a", "e", "o", " ", "\\w\\+", "^", "$", "^\\s*", "\\<\\w", "t.", "."],
    ...["[aeiou]", "\\(\\w\\)\\(\\w\\)", "e*", "\\d\\+", "", "zq", ".*", "\\."],
  ] as [string, ...string[]]);
}

/** An ex command, or one that `:g` runs when `nested`. */
function randomEx(next: () => number, nested = false): string {
  const range = nested && next() < 0.8 ? "" : randomRange(next);
  const kind = Math.floor(next() * (nested ? 6 : 8));
  if (kind <= 1) {
    const to = pick(next, ["", "x", "&&", "\\u&", "\\2\\1", "[&]", "~", "\\r"]);
    const flags = pick(next, [
      "",
      "",
      "/",
      "/g",
      "/g",
      "/&",
      "/i",
      "/gn",
      "/e",
    ]);
    return `${range}s/${randomPattern(next)}/${to}${flags}`;
  }
  if (kind === 2)
    return range + pick(next, ["d", "d 2", "d|d", "s", "&&", "~"]);
  if (kind === 3)
    return range + pick(next, ["m0", "m$", "m.", "t.", "t0", "t$", "t+", "m-"]);
  if (kind === 4) return range + pick(next, [">", "<", ">>", "> 2", "<<"]);
  if (kind === 5) {
    const keys = ["x", "A;", "Ihi", "~", "gUU", "$x", "wD", "ix", "f z", "J"];
    return `${range}norm ${pick(next, keys as [string, ...string[]])}`;
  }
  const whole = pick(next, ["", "", "%", "1,3", ".,$"]);
  const command = pick(next, ["g", "g", "v", "g!"]);
  return `${whole}${command}/${randomPattern(next)}/${randomEx(next, true)}`;
}

describe("ex commands match Neovim on random input", () => {
  const seed = Number(process.env.FUZZ_SEED ?? 20261227);
  const runs = Number(process.env.FUZZ_RUNS ?? 300);
  const next = random(seed);
  const texts = [
    ["one two  three", "  four 12 five", "", "a.b.c, eat", "\tat  the tea"],
    ["let a = 1;", "if (a) {", "  call(a, 7);", "}", "// tea", "return a;"],
    ["été déjà", "x", "  ", "naïve e e e"],
  ];
  const cases = Array.from({ length: runs }, (): EditorCase => {
    const lines = texts[Math.floor(next() * texts.length)] ?? [""];
    const line = Math.floor(next() * lines.length);
    const steps = Array.from({ length: 1 + Math.floor(next() * 4) }, () =>
      next() < 0.7
        ? `:${randomEx(next).replaceAll("<", "<lt>")}<CR>`
        : pick(next, ["&", "u", "j", "k", "w", "$", ".", "n", "2&", "G"]),
    );
    const flavor = next() < 0.3 ? ({ flavor: "vim" } as const) : undefined;
    const options = [undefined, ...Object.values(OPTION_SETS)][
      Math.floor(next() * 3)
    ];
    return {
      lines,
      cursor: { line, col: 0 },
      keys: steps.join(""),
      ...((options || flavor) && { options: { ...options, ...flavor } }),
    };
  });
  it.concurrent.each(cases.map((c, n) => [`#${n} ${caseName(c)}`, c] as const))(
    `seed ${seed}: %s`,
    async (_, c) => {
      await expectSameAsNvim(c);
    },
  );
});
