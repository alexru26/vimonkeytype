import { describe, expect, it } from "vitest";
import {
  byteLength,
  charClass,
  charWidth,
  colForVcol,
  cursorVcol,
  lastCol,
  makeIndent,
  nextCol,
  prevCol,
} from "./text";

describe("grapheme stepping", () => {
  const line = "a👍🏽é\tb";
  it("moves over whole user-perceived characters", () => {
    expect(nextCol(line, 0)).toBe(1);
    expect(nextCol(line, 1)).toBe(1 + "👍🏽".length);
    expect(prevCol(line, line.length - 1)).toBe(line.length - 2);
    expect(lastCol(line)).toBe(line.length - 1);
    expect(lastCol("")).toBe(0);
  });
});

describe("character boundaries", () => {
  // Only non-ASCII stretches go through Intl.Segmenter, so check the shortcut
  // against the segmenter on lines mixing ASCII with clusters that join it.
  const PIECES = [
    "a",
    " ",
    "\t",
    "\r\n",
    "\r",
    "\n",
    "e\u0301",
    "\u0301",
    "\u200d",
    "é",
    "日",
    "👍🏽",
    "👨‍👩‍👧",
    "🇫🇷",
    "\u{1F1E6}",
    "\u0600",
    "한",
    "\u1100\u1161",
    "क्षि",
    "#\ufe0f\u20e3",
  ];
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

  it("match Intl.Segmenter", () => {
    let seed = 7;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let run = 0; run < 3000; run++) {
      let line = "";
      const length = Math.floor(random() * 12);
      for (let i = 0; i < length; i++) {
        line += PIECES[Math.floor(random() * PIECES.length)] ?? "";
      }
      const expected = Array.from(segmenter.segment(line), (s) => s.index);
      const forward: number[] = [];
      for (let col = 0; col < line.length; col = nextCol(line, col)) {
        forward.push(col);
      }
      const backward: number[] = [];
      for (let col = line.length; col > 0;) {
        col = prevCol(line, col);
        backward.unshift(col);
      }
      expect(forward, JSON.stringify(line)).toEqual(expected);
      expect(backward, JSON.stringify(line)).toEqual(expected);
    }
  });
});

describe("byteLength", () => {
  it("counts UTF-8 bytes, which Neovim columns are", () => {
    expect(byteLength("a")).toBe(1);
    expect(byteLength("é")).toBe(2);
    expect(byteLength("日")).toBe(3);
    expect(byteLength("🎉")).toBe(4);
  });
});

describe("charWidth", () => {
  it("matches Neovim's display widths", () => {
    expect(charWidth("a", 0, 8)).toBe(1);
    expect(charWidth("日", 0, 8)).toBe(2);
    expect(charWidth("🎉", 0, 8)).toBe(2);
    expect(charWidth("\t", 0, 8)).toBe(8);
    expect(charWidth("\t", 5, 8)).toBe(3);
    expect(charWidth("\x01", 0, 8)).toBe(2);
  });
});

describe("cursorVcol", () => {
  it("puts a normal-mode cursor on the last cell of a tab and an insert one on the first", () => {
    expect(cursorVcol("\tx", 0, 8, false)).toBe(7);
    expect(cursorVcol("\tx", 0, 8, true)).toBe(0);
    expect(cursorVcol("\tx", 1, 8, false)).toBe(8);
  });
});

describe("colForVcol", () => {
  it("finds the character covering a screen column", () => {
    expect(colForVcol("a日b", 2, 8, false)).toBe(1);
    expect(colForVcol("a日b", 3, 8, false)).toBe(2);
    expect(colForVcol("ab", 10, 8, false)).toBe(1);
    expect(colForVcol("ab", 10, 8, true)).toBe(2);
  });
});

describe("charClass", () => {
  it("separates blanks, punctuation, words and emoji", () => {
    expect(charClass(" ")).toBe(0);
    expect(charClass(".")).toBe(1);
    expect(charClass("a")).toBe(2);
    expect(charClass("é")).toBe(2);
    expect(charClass("🎉")).toBe(3);
  });
});

describe("makeIndent", () => {
  it("uses tabs and then spaces, like 'noexpandtab'", () => {
    expect(makeIndent(19, 8, false)).toBe("\t\t   ");
    expect(makeIndent(0, 8, false)).toBe("");
  });

  it("uses only spaces with 'expandtab'", () => {
    expect(makeIndent(10, 4, true)).toBe(" ".repeat(10));
  });
});
