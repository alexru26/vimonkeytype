import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { createState, feedKeys, type Position } from "@/vim";
import { CopyPlanner, type CopyJob, type Site } from "./copy";
import { EditSolver } from "./edit";

function plannerFor(groups: readonly GroupId[]): CopyPlanner {
  const allowed = allowedCommands(groups);
  return new CopyPlanner(allowed, new EditSolver(allowed));
}

const REGISTERS: GroupId[] = ["basic-movement", "yank-put", "named-registers"];

/** A site where `pieces` go, before what is at `at`. */
function into(
  lines: readonly string[],
  at: Position,
  pieces: readonly string[],
  between: readonly string[] = [],
): Site {
  const before = lines.slice(0, at.line).reduce((n, l) => n + l.length + 1, 0);
  return {
    at: before + at.col,
    from: "",
    goal: pieces.join(""),
    between: [...pieces, ...between],
    pieces,
    typed: 0,
  };
}

describe("CopyPlanner", { timeout: 60_000 }, () => {
  it("finds one trip for each line where that beats appending", () => {
    // `3- "ayy 2j "Ayy 8k p` takes 15 keys, and this 14.
    const lines = CORPUS.find((s) => s.id === "js-cart")?.lines ?? [];
    const start = { line: 9, col: 41 };
    const typed = (keys: string) =>
      feedKeys(createState(lines, start), keys).lines;
    const target = typed('3-"ayy2j"Ayy8kp');
    expect(typed("3kyy5kP8jyy7kP")).toEqual(target);
    const takes = [`${lines[6] ?? ""}\n`, `${lines[8] ?? ""}\n`];
    const job: CopyJob = {
      lines,
      start,
      sites: [into(lines, { line: 1, col: 0 }, takes)],
      takes,
    };
    const planner = plannerFor(REGISTERS);
    expect(planner.matched(job, "named-registers", 15)).toBe(true);
    const plan = planner.follow(
      job,
      [
        [
          { take: takes[0] ?? "", name: "a" },
          { take: takes[1] ?? "", name: "A" },
          { site: 0, holds: takes.join("") },
        ],
      ],
      24,
    );
    expect(plan?.end.lines).toEqual(target);
    // A plain `p` puts all the register was given.
    expect(plan?.keystrokes).toBeLessThanOrEqual(15);
    expect(plan?.steps.at(-1)?.keys).not.toContain('"');
  });

  it("puts over a selection when Visual mode is allowed", () => {
    const lines = [
      "alpha one x two y three",
      "  .  .  .  .  .  .  .  .  bravo tail",
      "a  .  .  .",
      "b  .  .  .",
      "c  .  .  .",
      "  .  .  .  .  .  .  .  .  delta tail",
    ];
    const groups: GroupId[] = [...REGISTERS, "word-motions", "delete-operator"];
    const at = (line: number, word: string): Site => {
      const col = (lines[line] ?? "").indexOf(word);
      return {
        ...into(lines, { line, col }, ["alpha "]),
        from: word,
        between: ["", " ", `alpha ${word}`, `alpha${word}`],
      };
    };
    const job: CopyJob = {
      lines,
      start: { line: 0, col: 0 },
      sites: [at(1, "bravo "), at(5, "delta ")],
      takes: ["alpha ", "alpha"],
    };
    // ye, then `vep` and `veP` at the two words, with 4 keys to each.
    const shortest = (g: GroupId[]) => {
      const planner = plannerFor(g);
      let keys = 1;
      while (!planner.matched(job, "named-registers", keys)) keys++;
      return keys;
    };
    expect(shortest([...groups, "visual-char"])).toBeLessThan(shortest(groups));
  });

  it("counts a cell too far to look at as just out of reach", () => {
    // 60 columns are 7 moves of `9l`, more keys than it looks.
    const lines = [`one ${"- ".repeat(30)}end`, "", "x"];
    const job: CopyJob = {
      lines,
      start: { line: 0, col: 0 },
      sites: [into(lines, { line: 0, col: 64 }, ["one "])],
      takes: ["one "],
    };
    const planner = plannerFor(["basic-movement", "yank-put"]);
    // `y4l`, one more key than it looks, `P`.
    const least = 3 + planner.hop + 1 + 1;
    expect(planner.matched(job, "named-registers", least - 1)).toBe(false);
    expect(planner.matched(job, "named-registers", least)).toBe(true);
  });
});
