import { describe, expect, it } from "vitest";
import {
  commonPrefix,
  commonSuffix,
  diffText,
  editDistance,
  hunks,
  linesDistance,
  occurrences,
  type DiffPart,
} from "./diff";

/** Applies a diff to `a`, which must give `b`. */
function apply(parts: readonly DiffPart[]): { a: string; b: string } {
  let a = "";
  let b = "";
  for (const part of parts) {
    if (part.kind !== "insert") a += part.text;
    if (part.kind !== "delete") b += part.text;
  }
  return { a, b };
}

function changed(parts: readonly DiffPart[]): number {
  return parts
    .filter((p) => p.kind !== "same")
    .reduce((n, p) => n + Array.from(p.text).length, 0);
}

describe("editDistance", () => {
  it("counts insertions, deletions and substitutions", () => {
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("", "abc")).toBe(3);
    expect(editDistance("abc", "abc")).toBe(0);
    expect(editDistance("flaw", "lawn")).toBe(2);
  });

  it("stops past a limit", () => {
    expect(editDistance("aaaaaaaa", "bbbbbbbb", 3)).toBe(4);
    expect(editDistance("abc", "abd", 3)).toBe(1);
  });

  it("measures texts of lines", () => {
    expect(linesDistance(["one", "two"], ["one", "two"])).toBe(0);
    expect(linesDistance(["one", "two"], ["one two"])).toBe(1);
  });
});

describe("diffText", () => {
  it("turns one text into the other with the fewest edits", () => {
    const cases: [string, string][] = [
      ["kitten", "sitting"],
      ["wait: number", "foo: number"],
      ["one two three", "one three"],
      ["", "new"],
      ["gone", ""],
      ["a\nb\nc", "a\nc"],
      ["emoji 😀 here", "emoji 🎉 here"],
    ];
    for (const [a, b] of cases) {
      const parts = diffText(a, b);
      expect(apply(parts)).toEqual({ a, b });
      // A substitution costs a deletion and an insertion.
      expect(changed(parts)).toBeLessThanOrEqual(
        2 * editDistance(Array.from(a).join(""), b),
      );
    }
  });

  it("lists a changed run's deletions before its insertions", () => {
    expect(diffText("  wait: number,", "  foo: number,")).toEqual([
      { kind: "same", text: "  " },
      { kind: "delete", text: "wait" },
      { kind: "insert", text: "foo" },
      { kind: "same", text: ": number," },
    ]);
  });

  it("never splits a surrogate pair", () => {
    for (const part of diffText("x😀y", "x😃y")) {
      expect(part.text).not.toMatch(/^[\udc00-\udfff]|[\ud800-\udbff]$/);
    }
  });
});

describe("hunks", () => {
  it("finds each place two texts differ", () => {
    expect(hunks("one two three", "one 2 three")).toEqual([
      { aStart: 4, aEnd: 7, bStart: 4, bEnd: 5 },
    ]);
    expect(hunks("a b c d", "a x c y")).toEqual([
      { aStart: 2, aEnd: 3, bStart: 2, bEnd: 3 },
      { aStart: 6, aEnd: 7, bStart: 6, bEnd: 7 },
    ]);
  });

  it("joins places one shared character apart unless told not to", () => {
    expect(hunks("ab cd", "xy zw")).toHaveLength(1);
    expect(hunks("ab cd", "xy zw", false)).toHaveLength(2);
  });
});

describe("helpers", () => {
  it("measures shared ends", () => {
    expect(commonPrefix("abcd", "abxy")).toBe(2);
    expect(commonSuffix("xbcd", "ybcd")).toBe(3);
    expect(commonSuffix("abcd", "abcd", 2)).toBe(2);
  });

  it("counts occurrences, overlapping ones too", () => {
    expect(occurrences("aaaa", "aa")).toBe(3);
    expect(occurrences("abc", "")).toBe(0);
    expect(occurrences("abc", "d")).toBe(0);
  });
});
