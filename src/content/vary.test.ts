import { describe, expect, it } from "vitest";
import { seededRandom } from "@/tasks/random";
import { markedParts, vary, type CuratedText } from "./vary";

/** Every variation of `lines` that a few hundred draws find. */
function variations(
  lines: string,
  rules: Pick<CuratedText, "words" | "orders">,
): string[] {
  const text: CuratedText = {
    id: "t",
    kind: "code",
    language: "c",
    lines: lines.split("\n"),
    ...rules,
  };
  const found = new Set<string>();
  for (let seed = 0; seed < 300; seed++)
    found.add(vary(text, seededRandom(seed)).lines.join("\n"));
  return [...found].sort();
}

describe("vary", () => {
  it("changes the words of a set together, and whole words only", () => {
    expect(
      variations("item items itemize x.item", {
        words: ["item items / row rows"],
      }),
    ).toEqual(["item items itemize x.item", "row rows itemize x.row"]);
  });

  it("tells numbers from parts of other numbers", () => {
    expect(
      variations("1.5 21.5 1.55 1.5.0 (1.5)", { words: ["1.5 / 3"] }),
    ).toEqual(["1.5 21.5 1.55 1.5.0 (1.5)", "3 21.5 1.55 1.5.0 (3)"]);
  });

  it("changes a name before the field of a tuple", () => {
    expect(variations("a.0 + a.x", { words: ["a / b"] })).toEqual([
      "a.0 + a.x",
      "b.0 + b.x",
    ]);
  });

  it("swaps names rather than replacing one after the other", () => {
    expect(variations("a b", { words: ["a b / b a"] })).toEqual(["a b", "b a"]);
  });

  it("shuffles the pieces of a rule alike", () => {
    expect(
      variations("def f(a, b)\nf(1, 2)", {
        orders: [["f(‹a›, ‹b›)", "f(‹1›, ‹2›)"]],
      }),
    ).toEqual(["def f(a, b)\nf(1, 2)", "def f(b, a)\nf(2, 1)"]);
  });

  it("shuffles lines, and renames what it moved", () => {
    expect(
      variations("use a;\nuse b;", {
        words: ["a / z"],
        orders: [["‹use a;›\n‹use b;›"]],
      }),
    ).toEqual([
      "use a;\nuse b;",
      "use b;\nuse a;",
      "use b;\nuse z;",
      "use z;\nuse b;",
    ]);
  });

  it("refuses a piece the text has twice, or not at all", () => {
    expect(() => markedParts("a, b; a, b", "‹a›, ‹b›")).toThrow();
    expect(() => markedParts("a, b", "‹a›, ‹c›")).toThrow();
  });
});
