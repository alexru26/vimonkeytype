import { describe, expect, it } from "vitest";
import { seededRandom } from "@/tasks/random";
import { CORPUS, LONG_CORPUS, TEXTS } from "./corpus";
import {
  FEATURES,
  MAX_COLUMNS,
  MAX_LINES,
  commentstring,
  features,
  isLong,
} from "./snippet";
import { LACKS, SOURCES } from "./sources";
import { vary, wordOptions, wordPattern } from "./vary";

const ALL = [...CORPUS, ...LONG_CORPUS];
const named = ALL.map((s) => [s.id, s] as const);

/** The rules every text a task may be on follows. */
function checkLines(lines: readonly string[]): void {
  for (const line of lines) {
    expect(line, JSON.stringify(line)).toMatch(/^[\x20-\x7e]*$/);
    expect(line.length, line).toBeLessThanOrEqual(MAX_COLUMNS);
    expect(line, JSON.stringify(line)).not.toMatch(/\s$/);
  }
  expect(lines[0]).not.toBe("");
  expect(lines.at(-1)).not.toBe("");
}

describe("curated texts", () => {
  it("have unique ids", () => {
    const ids = ALL.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(named)("%s follows the rules", (_, text) => {
    checkLines(text.lines);
    if (isLong(text)) {
      expect(text.lines.length).toBeGreaterThanOrEqual(40);
      expect(text.lines.length).toBeLessThanOrEqual(100);
    } else {
      expect(text.lines.length).toBeGreaterThanOrEqual(8);
      expect(text.lines.length).toBeLessThanOrEqual(MAX_LINES);
    }
    expect(commentstring(text.language)).not.toBe("");
  });

  it("cover every source, with short and long texts", () => {
    expect(Object.keys(TEXTS)).toEqual(
      SOURCES.map((s) => s.id).filter((id) => id !== "own"),
    );
    for (const texts of Object.values(TEXTS)) {
      expect(texts.filter((t) => !isLong(t)).length).toBeGreaterThanOrEqual(7);
      expect(texts.filter(isLong).length).toBeGreaterThanOrEqual(2);
    }
  });

  it("offer what their source says", () => {
    for (const [id, texts] of Object.entries(TEXTS)) {
      const lacks = LACKS[id as keyof typeof TEXTS];
      for (const long of [false, true]) {
        const found = texts
          .filter((t) => isLong(t) === long)
          .map((t) => features(t.lines));
        for (const f of FEATURES) {
          if (f === "sentences" || f === "long") continue;
          expect(
            found.some((t) => t[f]),
            `${id}, ${long ? "long" : "short"}: ${f}`,
          ).toBe(!lacks.includes(f));
        }
      }
    }
  });
});

describe("variations of curated texts", () => {
  it.each(named)("%s keeps the rules however it varies", (_, text) => {
    const source = text.lines.join("\n");
    const taken = new Set<string>();
    for (const set of text.words ?? []) {
      const [original = [], ...others] = wordOptions(set);
      expect(others.length, set).toBeGreaterThan(0);
      for (const option of others) expect(option.length).toBe(original.length);
      // Every word is in the text, and in one set only.
      for (const word of original) {
        expect(source, word).toMatch(wordPattern([word]));
        expect(taken, word).not.toContain(word);
        taken.add(word);
      }
      // No new name is one the text already has, which would merge the two.
      for (const word of others.flat()) {
        if (original.includes(word)) continue;
        if (/^[\d.-]+$/.test(word)) continue;
        expect(source, word).not.toMatch(wordPattern([word]));
        expect(taken, word).not.toContain(word);
        taken.add(word);
      }
    }
    const seen = new Set<string>();
    for (let seed = 0; seed < 60; seed++) {
      const varied = vary(text, seededRandom(seed));
      expect(varied.lines.length).toBe(text.lines.length);
      checkLines(varied.lines);
      seen.add(varied.lines.join("\n"));
    }
    if (text.words || text.orders) expect(seen.size).toBeGreaterThan(5);
    else expect(seen.size).toBe(1);
  });

  it.each(TEXTS["html-jsx"].map((s) => [s.id, s] as const))(
    "%s keeps its tags however it varies",
    (_, text) => {
      const tags = (lines: readonly string[]) =>
        [...lines.join("\n").matchAll(/<\/?[A-Za-z][\w-]*/g)]
          .map(([tag]) => tag)
          .sort();
      const original = tags(text.lines);
      expect(original.length).toBeGreaterThan(0);
      for (let seed = 0; seed < 60; seed++)
        expect(tags(vary(text, seededRandom(seed)).lines)).toEqual(original);
    },
  );

  it("are the rule: only public-domain prose stays as it was written", () => {
    const fixed = ALL.filter((t) => !t.words && !t.orders);
    expect(fixed.every((t) => t.kind === "prose")).toBe(true);
    expect(fixed.length).toBeLessThanOrEqual(7);
  });
});

describe("features", () => {
  it("finds brackets only in pairs of the same kind", () => {
    const brackets = (...lines: string[]) => features(lines).brackets;
    for (const lines of [["1) one", "2) two"], ["(a]"], [") ("], ["{", "["]])
      expect(brackets(...lines), lines.join()).toBe(false);
    for (const lines of [["f()"], ["1) a [b]"], ["if x {", "  y", "}"]])
      expect(brackets(...lines), lines.join()).toBe(true);
  });

  it("tells texts taller than the window", () => {
    const rows = (count: number) => Array<string>(count).fill("x");
    expect(features(rows(MAX_LINES)).long).toBe(false);
    expect(features(rows(MAX_LINES + 1)).long).toBe(true);
  });

  it("finds brackets, paragraphs, sentences, quotes, tags and numbers", () => {
    expect(features(["a b", "c"])).toEqual({
      brackets: false,
      paragraphs: false,
      sentences: false,
      quotes: false,
      tags: false,
      numbers: false,
      long: false,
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
      long: false,
    });
  });
});
