/**
 * Differential tests of surrounds against the nvim-surround release
 * `package.json` pins. See `engine-cases.ts` for how they work.
 *
 * What the engine leaves out on purpose has no cases: `yS`, `ySS`, `cS`,
 * Visual `gS`, the insert mode mappings, the `i` surround, cancelling with a
 * key that types no character, and `:norm` that ends before a tag does. With
 * wide fuzz settings most failures are keys left over for a command the
 * engine does not have (`gd`, `>v`) or errors in the plugin itself.
 */
import { describe, it } from "vitest";
import { caseName, casesFor, expectSameAsNvim, random } from "./cases";
import { TEXTS, text } from "./corpus";
import { createState, feed, parseKeys } from "@/vim";
import type { EditorCase } from "./editor-driver";

const options = { surround: true };

/**
 * A key typed for new delimiters is a command of its own when there are no
 * old ones. An `<Esc>` ends those that wait for more: `[` and `]`, which the
 * engine does not have, and any at the end, where Neovim cannot be read.
 */
function ended(testCase: EditorCase): EditorCase {
  const { lines, cursor } = testCase;
  let state = createState(lines, cursor, options);
  const keys: string[] = [];
  for (const key of parseKeys(testCase.keys)) {
    const command = state.pending.length === 0 && state.mode === "normal";
    state = feed(state, key);
    keys.push(key === "<" ? "<lt>" : key);
    if (command && (key === "[" || key === "]")) keys.push("<Esc>");
  }
  if (state.pending.length > 0) keys.push("<Esc>");
  return { ...testCase, keys: keys.join("") };
}

/** Every kind of delimiter, some nested, and some far apart. */
const NESTED = [
  "call(foo[\"a b\"], { x: 'y' }, `t`)",
  "  ( spaced )  [ [ two ] ] ",
  "a = f(g(h(1)), obj.method(2, 3)) + (4)",
  "",
  "if (one ||",
  "    two) {",
  "  *star* _under_ |bar| 日本日",
  "}",
  '<div class="x"><b>bold</b> text</div>',
  "<ul>",
  "  <li>one</li>",
  "</ul>",
  '"a" \'b\' "c d" café "é"',
  "\ttab( x )\t",
  "last word",
];

const KEYS: Record<string, string[]> = {
  add: [
    "ysiw)",
    "ysiw(",
    "ysiwb",
    "ysiwB",
    "ysiw]",
    "ysiw[",
    "ysiw}",
    "ysiw{",
    "ysiw<lt>",
    "ysiw>",
    "ysiwa",
    "ysiwr",
    'ysiw"',
    "ysiw'",
    "ysiw`",
    "ysiw*",
    "ysiwq",
    "yss日",
    "ysaw)",
    "ysw)",
    "ys2w)",
    "yse)",
    "ysb)",
    "ys$)",
    "ys0)",
    "ys^)",
    "ysl)",
    "ysh)",
    "ysj)",
    "ysG)",
    "ysgg)",
    "ysip)",
    "ysap)",
    "ysi()",
    "ysa(}",
    'ysi")',
    "ysit)",
    "ysfe)",
    "ys/o<CR>)",
    "ys%)",
    "ys})",
    "ysgc)",
    "yss)",
    "yss(",
    'yss"',
    "ysiwtem<CR>",
    'ysiwtdiv class="a"<CR>',
    "ysiwt<lt>p><CR>",
    "ysiwTb<CR>",
    "ysiwt<CR>",
    "ysiwfprint<CR>",
    "yssfmain<CR>",
    "yssttitle<CR>",
  ],
  delete: [..."()[]{}bBrat\"'`qsfT*_|xe日", "<lt>", ">"].map((c) => `ds${c}`),
  change: [
    "cs)]",
    "cs)[",
    "cs({",
    "cs(}",
    "csb}",
    "csB)",
    "cs]b",
    "cs[(",
    "csr>",
    "cs>)",
    "cs<lt>]",
    "cs\"'",
    "cs'\"",
    "cs`)",
    'cs"(',
    "csq)",
    "css]",
    "cs{[",
    "cs*_",
    "cse日",
    "cs日(",
    "cst)",
    "csT)",
    "cstem<CR>",
    'cstp id="x"<CR>',
    "csTem<CR>",
    "cs)tb<CR>",
    'cs"fcall<CR>',
    "csfname<CR>",
  ],
  counts: [
    "2ysiw)",
    "3ysiw]",
    "10ysw)",
    "1ysw)",
    "12ysw)",
    "2yss(",
    "2ds)",
    "3dsb",
    "2ds[",
    "5ds)",
    "2cs)]",
    "2cs({",
    "2ysiwtb<CR>",
    "ys2iw)",
    "ys3s)",
    '"a2ysiw)',
    "3dst",
    "jjj2ds]",
    "2csts<CR>",
  ],
  repeat: [
    "ysiw)w.",
    "ysiw)j.",
    "ysiw)w2.",
    "2ysiw)j0.",
    "yss)j.",
    "yss)gg2.",
    "yss)ggj3.",
    "ysiwtem<CR>j0.",
    "ysiwff<CR>j0.",
    "ds).",
    "ds)j.",
    "ds)3.",
    "2ds).",
    'ds"j.',
    "ds*j.",
    "cs)].",
    "cs)]j.",
    "cs)]2.",
    'cs"(j.',
    "cs)tb<CR>j.",
    "csfname<CR>.",
    "cstb<CR>.",
    "2cs)].",
    // Cancelled ones ask again, or repeat what the search ran last.
    "ysiw<Esc>.)",
    "ysiw<Esc>w.",
    "ds<Esc>.)",
    "cs<Esc>.)]",
    "cs)<Esc>.",
    "cs*<Esc>.*x",
    "x..ysfQ.",
    "xds).",
    "xds*.",
    "ds)ys<Esc>.)",
    "ds)ysfQ.]",
    "xys<Esc>.",
    "ysiw)xj.",
    "ysiwt<Esc>.)",
    "cst<Esc>.",
  ],
  visual: [
    "vS)",
    "veS)",
    "veS(",
    "v$S)",
    "vjS]",
    "vkS]",
    "vbS}",
    "v2eS{",
    "ve2S)",
    "veStem<CR>",
    'veStp id="1"<CR>',
    "veSfname<CR>",
    'veS"',
    "veS<Esc>",
    "VS)",
    "VS(",
    "VjS{",
    "VkS}",
    "V2S{",
    "VStdiv<CR>",
    "V$S)",
    "<C-v>S)",
    "<C-v>jS)",
    "<C-v>jlS(",
    "<C-v>jllS]",
    "<C-v>2jelS)",
    "<C-v>jhhS)",
    "<C-v>kllS)",
    "<C-v>j$S)",
    "<C-v>2j$S(",
    "<C-v>j2S)",
    "<C-v>jlohS)",
    "<C-v>jStb<CR>",
    "veS)gvd",
    "VjS{gvd",
    "<C-v>jlS)gvr-",
    "x$veS).",
    "ysiw)jveS].",
    "veds)",
  ],
  others: [
    "ysiw)u",
    "ysiw)u<C-r>",
    "ysiw)ix<Esc>",
    "ysiw)jx",
    "$ysiw)j",
    "ds)u",
    "2ds)u<C-r>",
    "cs)]uu",
    "2cs)]u",
    "VS{u",
    "VS{u<C-r>",
    "<C-v>jS)u",
    "vjhd ds)",
    "Vk<Esc>ds)gvd",
    "vkh<Esc>ds)gvd",
    "Vj<Esc>cs)]gvd",
    "qqysiw)wq@q",
    "qqds)jq@q",
    'qqcs"(jq2@q',
    "qqysiwtb<CR>jq@q",
    "qqysiw)jq:norm @q<CR>",
    ":norm ysiw)<CR>",
    ":%norm yss)<CR>",
    ":%norm ysiw<CR>",
    ":%norm ds)<CR>",
    ":%norm cs\"'<CR>",
    ":%norm ysiwtem<C-v><CR><CR>",
    ":%norm ys/o<C-v><CR><CR>",
    ":%norm ys/o<C-v><CR><CR>x",
    ":%norm ys?o<C-v><CR><CR>",
    ":%norm ys/o<C-v><CR>)<CR>",
    "ys/o<CR><Esc>x",
    "ys?o<CR><Esc>x",
    "2ys/o<CR>)",
    "ys?o<CR>)",
    "ys/o<CR>tb<CR>",
    "ys/o<CR><Esc>.)",
    "ys/o<CR>)n.",
    "qqys/o<CR>)q@q",
    "qqys/o<CR>q@q)",
    "majVkS{`a",
    "jmakVS{`ad",
    "ysiwt",
    "ysiwtab<BS>c",
    "ysiwta<BS><BS>b",
    "ysiwtab<C-u>x<CR>",
    "ysiwta b<C-w>c<CR>",
    'yiwysiwt<C-r>"<CR>',
    "ysx",
    "ysiz",
    "d2s",
    "dss",
    "yw",
    "yyp",
    "cwx<Esc>",
    "ddp",
    "cc<Esc>",
    "vs<Esc>",
  ],
};

const NAMES = ["go", "c", "unicode", "blank", "html"];

function casesOf(keys: readonly string[]): EditorCase[] {
  const nested = NESTED.flatMap((line, row) =>
    [0, Math.floor(line.length / 3), line.length - 1].map((at) => ({
      line: row,
      // Not between the halves of a surrogate pair, which it has none of.
      col: Math.max(at, 0),
    })),
  );
  return keys.flatMap((k, n) => [
    ...casesFor([k], NAMES, options).filter((_, i) => i % 3 === n % 3),
    // Every command from some of the cursors, and every cursor in turn.
    ...nested
      .filter((_, i) => i % 6 === n % 6)
      .map((cursor) => ({ lines: [...NESTED], cursor, keys: k, options })),
  ]);
}

describe.concurrent("surround", () => {
  for (const [name, keys] of Object.entries(KEYS)) {
    describe(name, () => {
      it.each(
        casesOf(keys)
          .map(ended)
          .map((c) => [caseName(c), c] as const),
      )("%s", async (_, testCase) => {
        await expectSameAsNvim(testCase);
      });
    });
  }
});

const SEED = Number(process.env.FUZZ_SEED ?? 1);
const RUNS = Number(process.env.FUZZ_RUNS ?? 150);

/** Random surrounds after each other, on random texts. */
function randomCase(next: () => number): EditorCase {
  const pick = <T>(items: readonly T[]): T =>
    items[Math.floor(next() * items.length)] as T;
  const lines = next() < 0.6 ? NESTED : text(pick(Object.keys(TEXTS)));
  const line = Math.floor(next() * lines.length);
  const chars = Array.from(lines[line] ?? "");
  const col = chars.slice(0, Math.floor(next() * chars.length)).join("").length;
  const char = () => pick([..."()[]{}bBa\"'`*x", "<lt>", ">"]);
  const added = () => {
    const roll = next();
    if (roll < 0.1) return `t${pick(["b", "b x", "b>"])}<CR>`;
    return roll < 0.15 ? "fg<CR>" : roll < 0.18 ? "<Esc>" : char();
  };
  const found = () => (next() < 0.3 ? pick([..."tTfqsoe_|"]) : char());
  const count = () => (next() < 0.2 ? pick(["2", "3"]) : "");
  const motion = () =>
    pick(
      "w e b W $ 0 ^ iw aw iW l h j k G ip ap i( a( i\" a' a[ it at a< } { ge 2w 2j ) g_ %".split(
        " ",
      ),
    );
  const move = () => pick("w b j k 0 $ ^ G gg 3l h 2j W } % ge 4k".split(" "));
  const command = () => {
    const roll = next();
    if (roll < 0.25) return `${count()}ys${motion()}${added()}`;
    if (roll < 0.35) return `${count()}yss${added()}`;
    if (roll < 0.5) return `${count()}ds${found()}`;
    if (roll < 0.65) {
      const old = found();
      // Tags and functions ask for a name. When there are none, it runs as
      // commands, so it does not go to insert mode.
      const to = "tTf".includes(old) ? `${pick(["b", "b x"])}<CR>` : added();
      return `${count()}cs${old}${to}`;
    }
    if (roll < 0.8)
      return `${pick(["v", "V", "<C-v>"])}${move()}${next() < 0.4 ? move() : ""}${count()}S${added()}`;
    if (roll < 0.9) return `${count()}.`;
    return pick(["u", "<C-r>", "x", "dw", "p", "gv<Esc>", "J"]);
  };
  const steps = Array.from(
    { length: 1 + Math.floor(next() * 4) },
    () => (next() < 0.6 ? move() : "") + command(),
  );
  return {
    lines: [...lines],
    cursor: { line, col },
    keys: steps.join(""),
    options,
  };
}

describe.concurrent("random surrounds", () => {
  const next = random(SEED);
  it.each(
    Array.from({ length: RUNS }, () => ended(randomCase(next))).map(
      (c, n) => [`${SEED}/${n} ${caseName(c)}`, c] as const,
    ),
  )("%s", async (_, testCase) => {
    await expectSameAsNvim(testCase);
  });
});
