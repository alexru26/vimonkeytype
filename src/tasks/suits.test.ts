import { describe, expect, it } from "vitest";
import type { Snippet } from "@/content/snippet";
import { EVERY_SOURCE, type TextChoice } from "@/content/sources";
import { unsuitedGroups } from "./suits";

const own = (...lines: string[]): Snippet => ({
  id: `own-${lines.length}`,
  kind: "prose",
  language: "english",
  lines,
});
const words = own("some plain words", "and some more");
const long = own(...Array.from({ length: 17 }, () => "one plain line"));
const mine = (...texts: Snippet[]): TextChoice => ({
  sources: ["own"],
  own: texts,
});

describe("unsuitedGroups", () => {
  it("is empty while every source is chosen", () => {
    expect(
      unsuitedGroups(["tag-objects", "increment", "screen-scrolling"], {
        ...EVERY_SOURCE,
      }),
    ).toEqual([]);
  });

  it("names tags unless markup is chosen", () => {
    const groups = ["basic-movement", "tag-objects"] as const;
    expect(
      unsuitedGroups(groups, { sources: ["python", "prose"], own: [] }),
    ).toEqual(["tag-objects"]);
    expect(
      unsuitedGroups(groups, { sources: ["python", "html-jsx"], own: [] }),
    ).toEqual([]);
  });

  it("looks at what a person's own texts have", () => {
    const groups = [
      "word-motions",
      "sentence-objects",
      "matching-pair",
      "quote-objects",
      "surround",
      "increment",
    ] as const;
    expect(unsuitedGroups(groups, mine(words))).toEqual(groups.slice(1));
    expect(
      unsuitedGroups(groups, mine(words, own('f("x", 1)', "", "y"))),
    ).toEqual([]);
    // Texts of a source that is off do not count.
    expect(
      unsuitedGroups(["tag-objects"], {
        sources: ["go"],
        own: [own("<b>x</b>")],
      }),
    ).toEqual(["tag-objects"]);
  });

  it("needs a text that scrolls for the screen commands", () => {
    const groups = ["basic-movement", "screen-scrolling"] as const;
    expect(unsuitedGroups(groups, mine(words))).toEqual(["screen-scrolling"]);
    expect(unsuitedGroups(groups, mine(words, long))).toEqual([]);
  });

  it("counts short texts along with the ones that scroll", () => {
    const groups = [
      "screen-scrolling",
      "quote-objects",
      "delete-operator",
    ] as const;
    const quoted = own('say "hello" to them', "and go");
    expect(unsuitedGroups(groups, mine(long, quoted))).toEqual([]);
    expect(unsuitedGroups(groups, mine(long))).toEqual(["quote-objects"]);
  });

  it("does not take a lone bracket for a pair", () => {
    const groups = ["matching-pair", "bracket-objects", "increment"] as const;
    const list = own("1) buy new laces", "2) call the garage");
    expect(unsuitedGroups(groups, mine(list))).toEqual(groups.slice(0, 2));
  });

  it("is every group when there is no text", () => {
    expect(unsuitedGroups(["basic-movement"], mine())).toEqual([
      "basic-movement",
    ]);
    expect(
      unsuitedGroups(["basic-movement"], { sources: [], own: [words] }),
    ).toEqual(["basic-movement"]);
  });
});
