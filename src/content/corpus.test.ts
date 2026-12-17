import { describe, expect, it } from "vitest";
import { CORPUS, MAX_COLUMNS, MAX_LINES, features } from "./corpus";

describe("CORPUS", () => {
  it("has unique ids", () => {
    const ids = CORPUS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(CORPUS.map((s) => [s.id, s] as const))(
    "%s follows the corpus rules",
    (_, snippet) => {
      expect(snippet.lines.length).toBeGreaterThanOrEqual(8);
      expect(snippet.lines.length).toBeLessThanOrEqual(MAX_LINES);
      for (const line of snippet.lines) {
        expect(line, JSON.stringify(line)).toMatch(/^[\x20-\x7e]*$/);
        expect(line.length, line).toBeLessThanOrEqual(MAX_COLUMNS);
        expect(line, JSON.stringify(line)).not.toMatch(/\s$/);
      }
      expect(snippet.lines[0]).not.toBe("");
      expect(snippet.lines.at(-1)).not.toBe("");
    },
  );

  it("offers prose with paragraphs and programs with brackets", () => {
    const prose = CORPUS.filter((s) => s.kind === "prose");
    const code = CORPUS.filter((s) => s.kind === "code");
    expect(prose.every((s) => features(s.lines).paragraphs)).toBe(true);
    expect(prose.every((s) => features(s.lines).sentences)).toBe(true);
    // Markup has tags to match instead.
    const programs = code.filter((s) => s.language !== "html");
    expect(programs.every((s) => features(s.lines).brackets)).toBe(true);
  });

  it("offers markup with tags, and quotes and numbers to edit", () => {
    expect(
      CORPUS.filter((s) => features(s.lines).tags).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      CORPUS.filter((s) => features(s.lines).quotes).length,
    ).toBeGreaterThanOrEqual(4);
    expect(
      CORPUS.filter((s) => features(s.lines).numbers).length,
    ).toBeGreaterThanOrEqual(4);
  });
});

describe("features", () => {
  it("finds brackets, paragraphs, sentences, quotes, tags and numbers", () => {
    expect(features(["a b", "c"])).toEqual({
      brackets: false,
      paragraphs: false,
      sentences: false,
      quotes: false,
      tags: false,
      numbers: false,
    });
    expect(
      features(['f("x", 2)', "", "One. Two! Three?", "<b>", "bold</b>"]),
    ).toEqual({
      brackets: true,
      paragraphs: true,
      sentences: true,
      quotes: true,
      tags: true,
      numbers: true,
    });
  });
});
