import { describe, expect, it } from "vitest";
import { layoutLine, lineNumber, ruler } from "./layout";

describe("layoutLine", () => {
  it("expands tabs to the next tabstop and keeps wide characters two cells", () => {
    expect(layoutLine("a\t日", 8)).toEqual([
      { col: 0, text: "a", width: 1, tab: false },
      { col: 1, text: " ".repeat(7), width: 7, tab: true },
      { col: 2, text: "日", width: 2, tab: false },
    ]);
  });

  it("shows control characters in caret notation", () => {
    expect(layoutLine("\x01", 8)).toEqual([
      { col: 0, text: "^A", width: 2, tab: false },
    ]);
  });
});

describe("lineNumber", () => {
  it("is absolute on the cursor line and relative elsewhere", () => {
    expect([0, 1, 2, 3, 4].map((line) => lineNumber(line, 2))).toEqual([
      2, 1, 3, 1, 2,
    ]);
  });
});

describe("ruler", () => {
  it("shows the byte column and, when different, the screen column", () => {
    expect(ruler("abc", 0, 1, false, 8)).toBe("1,2");
    expect(ruler("\tx", 4, 0, false, 8)).toBe("5,1-8");
    expect(ruler("\tx", 4, 0, true, 8)).toBe("5,1");
    expect(ruler("日x", 0, 1, false, 8)).toBe("1,4-3");
    expect(ruler("", 2, 0, false, 8)).toBe("3,0-1");
  });
});
