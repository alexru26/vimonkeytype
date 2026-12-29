import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import {
  MovementSolver,
  bestByPosition,
  placedCursor,
} from "@/solver/movement";
import {
  LENGTH_WEIGHTS,
  MAX_KEYS,
  pickTarget,
  practiceOptions,
} from "./movement";
import { seededRandom } from "./random";

const GROUPS: readonly GroupId[] = [
  "basic-movement",
  "word-motions",
  "find-in-line",
];

function solver(lines: readonly string[], groups: readonly GroupId[]) {
  return new MovementSolver(lines, allowedCommands(groups), practiceOptions());
}

describe("pickTarget", () => {
  const text = CORPUS.find((t) => t.id === "ts-debounce");
  if (!text) throw new Error("the text is gone");
  const { lines } = text;
  const start = { line: 6, col: 4, topline: 0 };

  it("asks for as few keys as following every path finds", () => {
    const moves = solver(lines, GROUPS);
    const all = moves.explore(placedCursor(start.line, start.col), MAX_KEYS);
    const best = bestByPosition(all);
    for (let seed = 1; seed <= 60; seed++) {
      const focus = GROUPS[seed % GROUPS.length] ?? "word-motions";
      const found = pickTarget(
        moves,
        lines,
        start,
        [focus],
        new Set(),
        seededRandom(seed),
      );
      expect(found?.groups).toContain(focus);
      const { line, col } = found?.target ?? { line: -1, col: -1 };
      const id = best.get(`${line}:${col}`) ?? -1;
      expect(found?.optimal).toBe(all.get(id)?.keystrokes);
    }
  });

  it("gives each length there is its odds among them", () => {
    const moves = solver(lines, ["basic-movement", "word-motions"]);
    const all = moves.explore(placedCursor(start.line, start.col), MAX_KEYS);
    const there = new Set(
      [...bestByPosition(all).values()].map((id) => all.get(id)?.keystrokes),
    );
    const odds = [...LENGTH_WEIGHTS].filter(([length]) => there.has(length));
    const total = odds.reduce((n, [, weight]) => n + weight, 0);
    const draws = 300;
    const counts = new Map<number, number>();
    const random = seededRandom(1);
    for (let n = 0; n < draws; n++) {
      const found = pickTarget(moves, lines, start, [], new Set(), random);
      const keys = found?.optimal ?? 0;
      counts.set(keys, (counts.get(keys) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual(odds.map(([length]) => length));
    for (const [length, weight] of odds) {
      const share = (counts.get(length) ?? 0) / draws;
      expect(Math.abs(share - weight / total)).toBeLessThan(0.08);
    }
  });

  it("draws again when no target is as far as drawn", () => {
    const short = ["abcd"];
    const moves = solver(short, ["basic-movement"]);
    const pick = (exclude: ReadonlySet<string>, seed: number) =>
      pickTarget(
        moves,
        short,
        { line: 0, col: 0, topline: 0 },
        ["basic-movement"],
        exclude,
        seededRandom(seed),
      );
    for (let seed = 1; seed <= 20; seed++) {
      // `l` is too short to ask for, so `2l` and `3l` are all there is.
      const found = pick(new Set(), seed);
      expect(found?.optimal).toBe(2);
      expect([2, 3]).toContain(found?.target.col);
      expect(pick(new Set(["0:2", "0:3"]), seed)).toBeNull();
    }
  });
});
