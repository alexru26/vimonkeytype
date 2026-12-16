import { describe, expect, it } from "vitest";
import { BREAK, lineDiffs, readable } from "./diffView";

describe("lineDiffs", () => {
  it("marks deleted cells and places inserted text by column", () => {
    const diffs = lineDiffs(["  wait: number,"], ["  foo: number,"]);
    expect(diffs.get(0)).toEqual({
      deleted: new Set([2, 3, 4, 5]),
      inserts: new Map([[6, "foo"]]),
      joinsNext: false,
    });
  });

  it("shows text added at the end of a line", () => {
    const diffs = lineDiffs(["let x = 1", "y"], ["let x = 1;", "y"]);
    expect(diffs.get(0)?.inserts).toEqual(new Map([[9, ";"]]));
    expect(diffs.has(1)).toBe(false);
  });

  it("shows joined and opened lines as line breaks", () => {
    const joined = lineDiffs(["one", "two"], ["one two"]);
    expect(joined.get(0)).toMatchObject({ joinsNext: true });
    // What replaces the break shows where the next line starts.
    expect(joined.get(1)?.inserts).toEqual(new Map([[0, " "]]));
    const opened = lineDiffs(["one"], ["one", "new"]);
    expect(opened.get(0)?.inserts).toEqual(new Map([[3, `${BREAK}new`]]));
  });

  it("is empty when the text matches", () => {
    expect(lineDiffs(["same"], ["same"]).size).toBe(0);
  });

  it("shows a replaced line as one change, not letters kept here and there", () => {
    const diffs = lineDiffs(["There is nothing here"], ["in"]);
    expect(diffs.get(0)?.deleted.size).toBe("There is nothing here".length);
    expect(diffs.get(0)?.inserts).toEqual(new Map([[21, "in"]]));
  });
});

describe("readable", () => {
  it("folds short shared runs between changes, but keeps long ones", () => {
    expect(
      readable([
        { kind: "delete", text: "ab" },
        { kind: "same", text: "c" },
        { kind: "delete", text: "de" },
        { kind: "insert", text: "x" },
        { kind: "same", text: " long shared run" },
        { kind: "insert", text: "y" },
      ]),
    ).toEqual([
      { kind: "delete", text: "abcde" },
      { kind: "insert", text: "cx" },
      { kind: "same", text: " long shared run" },
      { kind: "insert", text: "y" },
    ]);
  });
});
