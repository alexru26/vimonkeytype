import { describe, expect, it } from "vitest";
import { typesOverLines } from "./task";
import { editTask } from "./testing";

const LINES = [
  "const total = items",
  "  .map(price);",
  "const wait = () => {",
  "  timer = undefined;",
  "  timer = setTimeout(run);",
  "}",
  "",
  "return total;",
];

const types = (keys: string, line = 0, col = 0) =>
  typesOverLines(editTask("ts-debounce", LINES, { line, col }, keys), "neovim");

describe("typesOverLines", () => {
  it("is true for text typed in place of text that spans lines", () => {
    expect(types("2Cpo<Esc>", 0, 6)).toBe(true);
    expect(types("2Stimer<Esc>", 3)).toBe(true);
    expect(types("ckfoo<Esc>", 1)).toBe(true);
    expect(types("cgex<Esc>", 1, 2)).toBe(true);
    expect(types("ci{foo<Esc>", 3, 2)).toBe(true);
    expect(types("Vjcfoo<Esc>")).toBe(true);
    expect(types("wvjcfoo<Esc>")).toBe(true);
    // Also when another change comes first or follows.
    expect(types("x2jddk2Sfoo<Esc>")).toBe(true);
    expect(types("2Sfoo<Esc>j.")).toBe(true);
    // Only the change that `.` repeats goes over a line's end.
    expect(types("wcefoo<Esc>w.", 0, 6)).toBe(false);
    expect(types("cefoo<Esc>.", 0, 14)).toBe(true);
    expect(types("Sfoo<Esc>j3.")).toBe(true);
    expect(types("2Sfoo<Esc>j1.")).toBe(true);
    expect(types("qq2Sfoo<Esc>jq@q")).toBe(true);
  });

  it("is false for joins, deletes, and text typed within lines", () => {
    expect(types("3J")).toBe(false);
    expect(types("V2jJ")).toBe(false);
    expect(types("vjd")).toBe(false);
    expect(types("2dd")).toBe(false);
    expect(types("cwlet<Esc>jdd")).toBe(false);
    expect(types("ddcwlet<Esc>")).toBe(false);
    expect(types("ofoo<Esc>")).toBe(false);
    expect(types("Afoo<Esc>j.")).toBe(false);
    expect(types("Sfoo<Esc>j.")).toBe(false);
    expect(types("A.<Esc>j.")).toBe(false);
    expect(types("qqAfoo<Esc>jq@q")).toBe(false);
    // Nothing is typed, or only blanks.
    expect(types("2S<Esc>")).toBe(false);
    expect(types("2S <Esc>")).toBe(false);
  });
});
