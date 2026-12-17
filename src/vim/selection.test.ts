import { describe, expect, it } from "vitest";
import {
  createState,
  feedKeys,
  sameSelection,
  selectionOf,
  selectionRows,
  withSelection,
  type Position,
  type Selection,
} from "./index";

const LINES = ["one two three", "", "four", "five six seven"];

function select(keys: string, at: Position = { line: 0, col: 4 }): Selection {
  const selection = selectionOf(feedKeys(createState(LINES, at), keys));
  if (!selection) throw new Error(`${keys} selects nothing`);
  return selection;
}

/** The selected text of every line, with `$` for a selected line break. */
function text(selection: Selection, lines = LINES): string[] {
  return [...selectionRows(lines, selection, 8)].map(
    ([line, { from, to, lineBreak }]) =>
      `${line}:${lines[line]?.slice(from, to)}${lineBreak ? "$" : ""}`,
  );
}

describe("selectionRows", () => {
  it("covers characters from end to end, line breaks between them", () => {
    expect(text(select("v2e"))).toEqual(["0:two three"]);
    expect(text(select("v2jh"))).toEqual(["0:two three$", "1:$", "2:four"]);
    expect(text(select("vkb", { line: 2, col: 2 }))).toEqual([
      "0:three$",
      "1:$",
      "2:fou",
    ]);
    expect(text(select("v$"))).toEqual(["0:two three$"]);
  });

  it("covers whole lines", () => {
    expect(text(select("Vj"))).toEqual(["0:one two three$", "1:$"]);
  });

  it("covers a block, with nothing on lines that do not reach it", () => {
    expect(text(select("<C-v>3jh"))).toEqual(["0: t", "1:", "2:r", "3:e "]);
    expect(text(select("<C-v>3j$"))).toEqual([
      "0:two three",
      "1:",
      "2:",
      "3: six seven",
    ]);
  });

  it("covers every character a block touches by screen column", () => {
    const lines = ["abcdef", "\tx"];
    const block: Selection = {
      mode: "visual-block",
      anchor: { line: 0, col: 2 },
      cursor: { line: 0, col: 4 },
      toLineEnd: false,
    };
    const both = { ...block, cursor: { line: 1, col: 0 } };
    expect(text(block, lines)).toEqual(["0:cde"]);
    // The tab fills columns 0 to 7, so the block is that wide.
    expect(text(both, lines)).toEqual(["0:abcdef", "1:\t"]);
  });
});

describe("sameSelection", () => {
  const same = (a: string, b: string) =>
    sameSelection(LINES, select(a), select(b), 8);

  it("takes either end for the cursor", () => {
    expect(same("ve", "veo")).toBe(true);
    expect(same("<C-v>3jl", "<C-v>3jlO")).toBe(true);
    expect(same("Vj", "Vj$")).toBe(true);
  });

  it("tells modes, ends and line breaks apart", () => {
    expect(same("ve", "vee")).toBe(false);
    expect(same("V", "v")).toBe(false);
    expect(same("v$", "v2e")).toBe(false);
    expect(same("<C-v>3jl", "<C-v>3j")).toBe(false);
  });
});

describe("withSelection", () => {
  it("goes on as if the selection had just been made", () => {
    const state = createState(LINES, { line: 0, col: 0 });
    const selection = select("v2j");
    const after = feedKeys(withSelection(state, selection), "d");
    expect(after.lines).toEqual(
      feedKeys(createState(LINES, { line: 0, col: 4 }), "v2jd").lines,
    );
    expect(selectionOf(withSelection(state, selection))).toEqual(selection);
    expect(selectionOf(state)).toBeNull();
  });
});
