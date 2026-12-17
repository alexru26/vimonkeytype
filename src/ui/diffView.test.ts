import { describe, expect, it } from "vitest";
import { diffText } from "@/solver/diff";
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

  it("shows text put in front of an indent in one piece", () => {
    const lines = ["    if (a) {", "      b();", "        c();", "    }"];
    const target = lines.map((line) => `    # ${line.slice(4)}`);
    const diffs = lineDiffs(lines, target);
    expect(
      lines.map((_, line) => [...(diffs.get(line)?.inserts ?? [])]),
    ).toEqual(lines.map(() => [[4, "# "]]));
    // Taking it out again strikes the same text.
    const back = lineDiffs(target, lines);
    for (const line of lines.keys()) {
      expect([...(back.get(line)?.deleted ?? [])]).toEqual([4, 5]);
    }
  });

  it("keeps both texts whatever it moves", () => {
    const pairs: [string, string][] = [
      ["a b b c", "a b b b c"],
      ["  x\n  y", "    x\n    y"],
      ["one  two", "one # # two"],
      ["# a # b", "a b"],
      [" a  a ", "a a"],
    ];
    for (const [a, b] of pairs) {
      const parts = readable(diffText(a, b));
      const join = (skip: string) =>
        parts
          .filter((p) => p.kind !== skip)
          .map((p) => p.text)
          .join("");
      expect(join("insert")).toBe(a);
      expect(join("delete")).toBe(b);
    }
  });
});
