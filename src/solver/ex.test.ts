import { describe, expect, it } from "vitest";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { createState, runEx, step, type Position } from "@/vim";
import { EditSolver } from "./edit";
import { ExPlanner, address, lineKeys, linePattern, rangeText } from "./ex";
import { placedCursor } from "./movement";

const LINES = [
  "let total = 0;",
  "for (let i = 0; i < n; i++) {",
  "  total += items[i];",
  "  log(total);",
  "}",
  "",
  "return total;",
];

// Trying every line is slow on a busy machine.
const SLOW = { timeout: 60_000 };

const EX: GroupId[] = ["substitute", "ex-lines", "ex-global", "ex-normal"];

/** The shortest keys found that make `target` of `lines`. */
function keysFor(
  target: readonly string[],
  groups: readonly GroupId[],
  {
    lines = LINES,
    start = { line: 0, col: 0 },
    word,
  }: {
    lines?: readonly string[];
    start?: Position;
    word?: { from: string; to: string };
  } = {},
): string | null {
  const allowed = allowedCommands(groups);
  const planner = new ExPlanner(allowed, new EditSolver(allowed));
  const ways = planner.ways(lines, target, word);
  const cursor = placedCursor(start.line, start.col);
  const plan = planner.solve(lines, cursor, ways, target, 30);
  if (!plan) return null;
  const keys = plan.steps.flatMap((s) => s.keys);
  expect(plan.keystrokes).toBe(keys.length);
  let state = createState(lines, start);
  for (const key of keys) {
    const result = step(state, key, (c) => allowed.has(c));
    expect(result.blocked).toBeNull();
    state = result.state;
  }
  expect(state.lines).toEqual(target);
  for (const s of plan.steps)
    for (const g of s.groups) expect(groups).toContain(g);
  return keys.join("");
}

/** `LINES` after an ex command. */
function after(line: string, lines: readonly string[] = LINES) {
  return runEx(createState(lines, { line: 0, col: 0 }), line).lines;
}

describe("rangeText", () => {
  it("finds the shortest text for lines, relative to the cursor", () => {
    expect(rangeText(2, 2, 2, 9)).toBe(":");
    expect(rangeText(3, 3, 2, 9)).toBe(":+");
    expect(rangeText(2, 4, 2, 9)).toBe("3:");
    expect(rangeText(0, 8, 4, 9)).toBe(":%");
    expect(rangeText(4, 8, 4, 9)).toBe("5:");
    expect(rangeText(4, 18, 4, 19)).toBe("15:");
    expect(rangeText(3, 8, 4, 9)).toBe(":-,$");
    expect(rangeText(0, 4, 4, 9)).toBe(":1,");
    expect(rangeText(1, 6, 4, 9)).toBe(":-3,+2");
  });

  it("gives every range its lines", () => {
    const lines = Array.from({ length: 7 }, (_, i) => `line ${i}`);
    for (let at = 0; at < 7; at++)
      for (let first = 0; first < 7; first++)
        for (let last = first; last < 7; last++) {
          if (first === 0 && last === 6) continue;
          let state = createState(lines, { line: at, col: 0 });
          const typed = [...rangeText(first, last, at, 7), "d", "<CR>"];
          for (const key of typed) state = step(state, key).state;
          expect(state.lines).toEqual(
            lines.filter((_, line) => line < first || line > last),
          );
        }
  });

  it("names lines by their distance or by the ends of the text", () => {
    expect(address(5, 2, 9)).toBe("+3");
    expect(address(0, 5, 9)).toBe("1");
    expect(address(8, 2, 9)).toBe("$");
    expect(address(7, 2, 9)).toBe("+5");
  });
});

describe("lineKeys", () => {
  it("types control characters with <C-v>", () => {
    expect(lineKeys("a\x01")).toEqual(["a", "<C-v>", "<C-a>"]);
    expect(lineKeys("\x1b")).toEqual(["<C-v>", "<Esc>"]);
  });
});

describe("linePattern", () => {
  const lines = ["a.b", "axb", "", "cat", "/x"];
  const pattern = (yes: number[], no: number[]) =>
    linePattern(lines, new Set(yes), new Set(no));

  it("finds what tells lines apart", () => {
    expect(pattern([3], [0, 1, 2, 4])).toBe("/c/");
    expect(pattern([2], [0, 1, 3, 4])).toBe("/^$/");
    expect(pattern([0, 1, 3, 4], [2])).toBe("/./");
    expect(pattern([0], [1, 2, 3, 4])).toBe("/\\./");
  });

  it("uses another delimiter for a slash, or a pattern without one", () => {
    expect(pattern([4], [0, 1, 2, 3])).toBe("#/#");
  });

  it("is null when nothing does", () => {
    expect(linePattern(["a", "a"], new Set([0]), new Set([1]))).toBeNull();
  });
});

describe("ExPlanner", () => {
  it("substitutes on a line, a range and every line", () => {
    const only = ["substitute"] as const;
    expect(keysFor(after("4s/total/sum"), only)).toBe(":+3s/total/sum<CR>");
    expect(keysFor(after("%s/total/sum"), only)).toBe(":%s/total/sum<CR>");
    expect(keysFor(after("%s/;"), only)).toBe(":%s/;<CR>");
    expect(keysFor(after("1,3s/$/!"), only)).toBe("3:s/$/!<CR>");
  });

  it("needs the g flag for a word that is there twice", () => {
    const word = { from: "i", to: "k" };
    expect(keysFor(after("2s/i/k/g"), ["substitute"], { word })).toBe(
      ":+s/i/k/g<CR>",
    );
  });

  it("finds characters with a meaning by `.`, and widens the range", () => {
    // No line before the one that changes has a match.
    expect(keysFor(after("3s/\\[i\\]"), ["substitute"])).toBe("3:s/.i]<CR>");
  });

  it("escapes what a replacement gives a meaning", () => {
    const lines = ["a/b", "x"];
    expect(keysFor(["a&b", "x"], ["substitute"], { lines })).toBe(
      ":s#/#\\&<CR>",
    );
  });

  it("deletes, moves, copies and shifts lines", () => {
    const only = ["ex-lines"] as const;
    expect(keysFor(after("4,5d"), only)).toBe(":+3d2<CR>");
    expect(keysFor(after("5,6m1"), only)).toBe(":+,+3m+5<CR>");
    expect(keysFor(after("1t$"), only)).toBe(":t$<CR>");
    expect(keysFor(after("3,4>"), only)).toBe(":+2>2<CR>");
    // No line above has an indent to lose.
    expect(keysFor(after("3,4<"), only)).toBe("4:<<CR>");
  });

  it("gives a count of lines when that is shorter than a range", () => {
    const lines = ["a a", "b", "a", "a", "a", "a"];
    const made = after("3,5s/a/yy/g", lines);
    expect(keysFor(made, ["substitute"], { lines })).toBe(":+s/a/yy/4<CR>");
  });

  it("adds text next to an equal character from either side of it", () => {
    const lines = ["aab", "b"];
    expect(keysFor(["aaab", "b"], ["substitute"], { lines })).toBe(
      ":s/^/a<CR>",
    );
  });

  it("finds nothing longer than any short line operation", SLOW, () => {
    // Every line typed with these characters, from every line of the text.
    const lines = ["a", "b", "c", "d"];
    const allowed = allowedCommands(["ex-lines"]);
    const planner = new ExPlanner(allowed, new EditSolver(allowed));
    let typed = [""];
    for (let size = 0; size < 4; size++)
      typed = typed.flatMap((t) => [
        t,
        ...[..."+-,$%.2dmt>"].map((ch) => t + ch),
      ]);
    for (let line = 0; line < lines.length; line++) {
      const start = { line, col: 0 };
      const found = new Map<string, number>();
      for (const text of new Set(typed)) {
        // Hints name lines from the cursor, as the line numbers do.
        if (/^\d|[,mt]2/.test(text)) continue;
        const end = runEx(createState(lines, start), text);
        if (end.message?.startsWith("E") || end.lines.length === 1) continue;
        const key = end.lines.join("\n");
        const keys = text.length + 2;
        if (keys < (found.get(key) ?? Infinity)) found.set(key, keys);
      }
      found.delete(lines.join("\n"));
      expect(found.size).toBeGreaterThan(30);
      for (const [key, keys] of found) {
        const target = key.split("\n");
        const ways = planner.ways(lines, target);
        const plan = planner.solve(
          lines,
          placedCursor(line, 0),
          ways,
          target,
          30,
        );
        // `:>>>>` and further are not tried.
        if (!plan && /\t{4}/.test(key)) continue;
        expect(plan?.keystrokes, key).toBeLessThanOrEqual(keys);
      }
    }
  });

  it("moves the lines between when that is shorter", () => {
    // Line 1 down past line 3 is lines 2 and 3 up.
    expect(keysFor(after("2,3m0"), ["ex-lines"])).toBe(":m+2<CR>");
  });

  it("finds lines with :g and :v", () => {
    const only = ["ex-global"] as const;
    expect(keysFor(after("g/total/d"), only)).toBe(":g/a/d<CR>");
    const lines = ["a", "", "b", "", "c"];
    expect(keysFor(["a", "b", "c"], only, { lines })).toBe(":v/./d<CR>");
  });

  it("runs normal commands over a range", () => {
    const groups: GroupId[] = ["ex-normal", "insert-append", "increment"];
    expect(keysFor(after("1,3norm A,"), groups)).toBe("3:norm A,<CR>");
    expect(keysFor(after("%norm \x01"), groups)).toBe("2:norm<C-v><C-a><CR>");
  });

  it("takes the shortest of the commands selected", () => {
    const groups: GroupId[] = [...EX, "insert-append"];
    expect(keysFor(after("1,3norm A,"), groups)).toBe("3:s/$/,<CR>");
  });

  it("goes to the lines first when that takes fewer keys", () => {
    const groups: GroupId[] = ["ex-lines", "line-jumps"];
    const lines = Array.from({ length: 16 }, (_, i) => `${i} text`);
    expect(keysFor(after("10,12m1", lines), groups, { lines })).toBe(
      "10G3:m1<CR>",
    );
    expect(keysFor(after("12,15d", lines), groups, { lines })).toBe(
      ":+11d4<CR>",
    );
  });

  it("uses only what is allowed", () => {
    expect(keysFor(after("4,5d"), ["substitute"])).toBeNull();
    expect(keysFor(after("%s/total/sum"), ["ex-lines"])).toBeNull();
    // `:norm` has nothing to run without an edit.
    expect(keysFor(after("1,3norm A,"), ["ex-normal"])).toBeNull();
  });
});
