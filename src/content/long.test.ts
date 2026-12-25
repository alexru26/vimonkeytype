import { describe, expect, it } from "vitest";
import { CORPUS } from "./corpus";
import {
  LONG_CORPUS,
  MAX_COLUMNS,
  MAX_LONG_LINES,
  MIN_LONG_LINES,
} from "./long";

describe("LONG_CORPUS", () => {
  it("has ids of its own", () => {
    const ids = [...CORPUS, ...LONG_CORPUS].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(LONG_CORPUS.map((s) => [s.id, s] as const))(
    "%s follows the corpus rules",
    (_, snippet) => {
      expect(snippet.lines.length).toBeGreaterThanOrEqual(MIN_LONG_LINES);
      expect(snippet.lines.length).toBeLessThanOrEqual(MAX_LONG_LINES);
      for (const line of snippet.lines) {
        expect(line, JSON.stringify(line)).toMatch(/^[\x20-\x7e]*$/);
        expect(line.length, line).toBeLessThanOrEqual(MAX_COLUMNS);
        expect(line, JSON.stringify(line)).not.toMatch(/\s$/);
      }
      expect(snippet.lines[0]).not.toBe("");
      expect(snippet.lines.at(-1)).not.toBe("");
    },
  );

  it("offers code and prose", () => {
    expect(LONG_CORPUS.some((s) => s.kind === "prose")).toBe(true);
    expect(LONG_CORPUS.filter((s) => s.kind === "code").length).toBeGreaterThan(
      3,
    );
  });
});
