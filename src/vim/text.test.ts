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
    expect(makeIndent(19, 8)).toBe("\t\t   ");
    expect(makeIndent(0, 8)).toBe("");
  });
});
