/** What the differential test files share: making, naming and running cases. */
import { expect } from "vitest";
import { TEXTS, text } from "./corpus";
import type { EditorCase, CaseOptions, Position } from "./editor-driver";
import { createEngineDriver, showsMatch } from "./engine-driver";
import { createNvimDriver } from "./nvim-driver";

export const engine = createEngineDriver();
export const nvim = createNvimDriver();

export async function expectSameAsNvim(testCase: EditorCase): Promise<void> {
  const [actual, expected] = await Promise.all([
    engine.run(testCase),
    nvim.run(testCase),
  ]);
  if (expected.mode === "cmdline") {
    // While 'incsearch' shows a match on another line, Neovim's
    // `getjumplist()` has an entry for the start, which no command made.
    actual.jumplist = expected.jumplist;
    // Without a match for a `:s` or `:g`, `nvim_win_get_cursor()` is where
    // the search started, though the window shows the cursor in its place.
    if (expected.cmdline?.type === ":" && !showsMatch(testCase))
      expected.cursor = actual.cursor;
  }
  expect(actual, JSON.stringify(testCase)).toEqual(expected);
}

/** A few interesting cursor positions in a buffer: ends, middles, blanks. */
export function cursors(lines: readonly string[]): Position[] {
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
export const OPTION_SETS: Readonly<Record<string, CaseOptions>> = {
  "et sw=4": { tabstop: 4, shiftwidth: 4, expandtab: true },
  "noet sw=4": { tabstop: 8, shiftwidth: 4, expandtab: false },
};

export function casesFor(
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

export function caseName(c: EditorCase): string {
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

/** Small, fast, seedable PRNG (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
