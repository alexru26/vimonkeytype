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

/** A random command sequence that sticks to what M1 supports. */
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
    } else if (roll < 0.75) {
      const target = chars.length > 0 ? pick(chars) : "x";
      keys +=
        pick(FIND_KEYS) +
        (target === "<" ? "<lt>" : target === "\t" ? "<Tab>" : target);
      afterFind = true;
    } else {
      afterFind = false;
      keys += pick(INSERT_KEYS);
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
