/**
 * Differential tests on random input. `FUZZ_SEED` and `FUZZ_RUNS` widen them.
 */
import { describe, it } from "vitest";
import { OPTION_SETS, caseName, expectSameAsNvim, random } from "./cases";
import { TEXTS, text } from "./corpus";
import type { EditorCase } from "./editor-driver";
import { COMMENTSTRINGS } from "./engine-cases";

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
 * without a match may go to where the last jump started, so `jumped` leaves
 * `%` out.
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
