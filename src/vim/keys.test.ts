import { describe, expect, it } from "vitest";
import { formatKeys, isPrintable, parseKeys } from "./keys";

describe("parseKeys", () => {
  it("splits plain characters, including ones outside the BMP", () => {
    expect(parseKeys("3wé🎉")).toEqual(["3", "w", "é", "🎉"]);
  });

  it("normalizes special key names case-insensitively", () => {
    expect(
      parseKeys("<esc><Enter><RETURN><cr><BS><space><lt><Bar><BSlash>"),
    ).toEqual(["<Esc>", "<CR>", "<CR>", "<CR>", "<BS>", " ", "<", "|", "\\"]);
  });

  it("lowercases control keys and maps the ones vim treats as other keys", () => {
    expect(parseKeys("<C-W><c-r><C-[><C-m><C-i><C-j>")).toEqual([
      "<C-w>",
      "<C-r>",
      "<Esc>",
      "<CR>",
      "<Tab>",
      "<NL>",
    ]);
  });

  it("takes an unknown or unclosed sequence literally, like vim", () => {
    expect(parseKeys("<foo>")).toEqual(["<", "f", "o", "o", ">"]);
    expect(parseKeys("a<")).toEqual(["a", "<"]);
    expect(parseKeys("<>")).toEqual(["<", ">"]);
  });
});

describe("formatKeys", () => {
  it("round-trips through parseKeys", () => {
    const keys = parseKeys("f<lt>i <Esc><C-w>");
    expect(formatKeys(keys)).toBe("f<lt>i<Space><Esc><C-w>");
    expect(parseKeys(formatKeys(keys))).toEqual(keys);
  });
});

describe("isPrintable", () => {
  it("is true for text and false for special keys", () => {
    expect(["a", "<", " ", "日", "👍🏽"].map(isPrintable)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(["<Esc>", "<C-w>", "<Tab>", ""].map(isPrintable)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});
