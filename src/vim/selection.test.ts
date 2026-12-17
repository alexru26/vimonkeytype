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

describe("a block after `$`", () => {
  const lines = ["abcdefgh", "abcdefghijkl", "abcdefghij"];
  const state = createState(lines, { line: 0, col: 2 });

  /** The lines left once the rows of `selection` are cut out. */
  function cut(selection: Selection): string[] {
    const rows = selectionRows(lines, selection, 8);
    return lines.map((line, i) => {
      const row = rows.get(i);
      return row ? line.slice(0, row.from) + line.slice(row.to) : line;
    });
  }

  function selected(keys: string): Selection {
    const selection = selectionOf(feedKeys(state, keys));
    if (!selection) throw new Error(`${keys} selects nothing`);
    return selection;
  }

  it("reaches the end of every line", () => {
    for (const keys of ["<C-v>2j$", "$<C-v>2j"]) {
      expect(selected(keys).toLineEnd).toBe(true);
      expect(cut(selected(keys))).toEqual(feedKeys(state, `${keys}d`).lines);
    }
  });

  it("stops at its corners once the cursor moves along the line", () => {
    expect(selected("<C-v>2j$h").toLineEnd).toBe(false);
    expect(cut(selected("<C-v>2j$h"))).toEqual(["ab", "abkl", "ab"]);
    expect(feedKeys(state, "<C-v>2j$hd").lines).toEqual(["ab", "abkl", "ab"]);
  });

  it("stops at its corners after `o` or a text object that is not one", () => {
    for (const keys of ["<C-v>2j$o", "<C-v>2j$ix", "<C-v>2j$ax"]) {
      expect(selected(keys).toLineEnd).toBe(false);
      expect(cut(selected(keys))).toEqual(["ab", "abl", "ab"]);
      expect(feedKeys(state, `${keys}d`).lines).toEqual(["ab", "abl", "ab"]);
    }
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
