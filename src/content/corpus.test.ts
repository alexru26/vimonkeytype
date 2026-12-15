import { describe, expect, it } from "vitest";
import { CORPUS, features } from "./corpus";

describe("CORPUS", () => {
  it("has unique ids", () => {
    const ids = CORPUS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(CORPUS.map((s) => [s.id, s] as const))(
    "%s follows the corpus rules",
    (_, snippet) => {
      expect(snippet.lines.length).toBeGreaterThanOrEqual(8);
      expect(snippet.lines.length).toBeLessThanOrEqual(24);
      for (const line of snippet.lines) {
        expect(line, JSON.stringify(line)).toMatch(/^[\x20-\x7e]*$/);
        expect(line.length, line).toBeLessThanOrEqual(72);
        expect(line, JSON.stringify(line)).not.toMatch(/\s$/);
      }
      expect(snippet.lines[0]).not.toBe("");
      expect(snippet.lines.at(-1)).not.toBe("");
    },
  );

  it("offers prose with paragraphs and code with brackets", () => {
    const prose = CORPUS.filter((s) => s.kind === "prose");
    const code = CORPUS.filter((s) => s.kind === "code");
    expect(prose.every((s) => features(s.lines).paragraphs)).toBe(true);
    expect(prose.every((s) => features(s.lines).sentences)).toBe(true);
    expect(code.every((s) => features(s.lines).brackets)).toBe(true);
  });
});

describe("features", () => {
  it("finds brackets, paragraphs and sentences", () => {
    expect(features(["a b", "c"])).toEqual({
      brackets: false,
      paragraphs: false,
      sentences: false,
    });
    expect(features(["f(x)", "", "One. Two! Three?"])).toEqual({
      brackets: true,
      paragraphs: true,
      sentences: true,
    });
  });
});
