import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import type { Snippet } from "@/content/snippet";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { EditSolver } from "@/solver/edit";
import { createState, feed, feedKeys, type Position } from "@/vim";
import type { EditCandidate } from "./edit";
import { MacroMaker } from "./macro";
import { practiceOptions } from "./movement";
import { seededRandom } from "./random";

interface Place {
  readonly id: string;
  readonly start: Position;
}

const PYTHON: Place = { id: "py-words", start: { line: 8, col: 64 } };
const QUEUE: Place = { id: "ts-queue", start: { line: 9, col: 18 } };
const WORDS: Place = { id: "py-words", start: { line: 6, col: 32 } };
const C: Place = { id: "c-reverse", start: { line: 7, col: 10 } };

function snippetOf({ id }: Place): Snippet {
  const snippet = CORPUS.find((s) => s.id === id);
  if (!snippet) throw new Error(`No text ${id}`);
  return snippet;
}

function typed(keys: string, place = PYTHON): readonly string[] {
  const { lines, language } = snippetOf(place);
  const options = practiceOptions("neovim", language);
  return feedKeys(createState(lines, place.start, options), keys).lines;
}

interface Made {
  readonly task: EditCandidate;
  readonly keys: readonly string[];
  /** The way to the first line, and the edits made on each. */
  readonly reach: string;
  readonly edits: readonly string[];
  /** The key that goes on to the next line. */
  readonly next: string;
  readonly lines: number;
}

/** Macro tasks made from one place. */
function macros(groups: GroupId[], seeds: number, place = PYTHON): Made[] {
  const allowed = allowedCommands(groups);
  const snippet = snippetOf(place);
  const options = practiceOptions("neovim", snippet.language);
  const solver = new EditSolver(allowed, options);
  const found: Made[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    const maker = new MacroMaker(allowed, solver, seededRandom(seed));
    const task = maker.make(snippet, snippet.lines, place.start);
    if (!task) continue;
    const keys = task.hint.map((s) => s.keys.join(""));
    const from = keys.indexOf("qq");
    found.push({
      task,
      keys,
      reach: keys.slice(0, from).join(""),
      edits: keys.slice(from + 1, keys.lastIndexOf("q") - 1),
      next: keys[keys.lastIndexOf("q") - 1] ?? "",
      lines: task.edits,
    });
  }
  return found;
}

const goesUp = ({ next }: Made) => next === "k" || next === "-";

/** `>>` or `gcc` on all the lines at once, from where the macro starts. */
const onLines = (keys: string, made: Made) =>
  goesUp(made)
    ? `${keys.slice(0, -1)}${made.lines - 1}k`
    : `${made.lines}${keys}`;

const size = (keys: string) => keys.replace(/<[\w-]+>/g, "x").length;

describe("MacroMaker", { timeout: 120_000 }, () => {
  it("makes no macro where counts make the same edits in fewer keys", () => {
    expect(typed("k3gcc3>>")).toEqual(typed("kqqgcc>>jq2@q"));
    const made = macros(
      ["basic-movement", "insert-append", "indent", "commenting", "macros"],
      150,
    );
    expect(made.length).toBeGreaterThan(20);
    for (const macro of made) {
      const { task, keys, reach, edits, lines } = macro;
      if (!edits.every((k) => k === ">>" || k === "gcc")) continue;
      // Comments go at the least indent of the lines a count takes, so
      // counts may make another text.
      const rest = edits.slice(1).map((k) => `${lines}${k}`);
      const counted = `${reach}${onLines(edits[0] ?? "", macro)}${rest.join("")}`;
      if (size(counted) <= task.optimal)
        expect(typed(counted), keys.join(" ")).not.toEqual(task.target);
    }
  });

  it("makes only macros shorter than a count and then `.` on each line", () => {
    const made = macros(
      ["basic-movement", "insert-append", "indent", "dot-repeat", "macros"],
      150,
    );
    let checked = 0;
    for (const macro of made) {
      const { task, keys, reach, edits, lines } = macro;
      const other = edits.find((k) => k !== ">>") ?? "";
      if (edits.length !== 2 || !edits.includes(">>")) continue;
      checked++;
      const passes = goesUp(macro)
        ? `${reach}${other}${"k.".repeat(lines - 1)}${lines}>>`
        : `${reach}${lines}>>${other}${"j.".repeat(lines - 1)}`;
      expect(typed(passes), keys.join(" ")).toEqual(task.target);
      expect(task.optimal, keys.join(" ")).toBeLessThan(size(passes));
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("makes no macro that going back up the lines beats", () => {
    const pride: Place = { id: "prose-pride", start: { line: 3, col: 58 } };
    expect(typed("jIhad<Esc>j.j.gc2k", pride)).toEqual(
      typed("jqqIhad<Esc>gccjq2@q", pride),
    );
    const rust: Place = { id: "rust-stack", start: { line: 10, col: 17 } };
    expect(typed("9k^x+.+.>2k", rust)).toEqual(typed("9kqq^x>>jq2@q", rust));
    const made = macros(
      [
        "basic-movement",
        "line-positions",
        "insert-append",
        "single-chars",
        "indent",
        "commenting",
        "dot-repeat",
        "macros",
      ],
      150,
    );
    let checked = 0;
    for (const { task, keys, reach, edits, next, lines } of made) {
      const other = edits.find((k) => k !== ">>" && k !== "gcc");
      const lined = edits.find((k) => k === ">>" || k === "gcc");
      if (edits.length !== 2 || !other || !lined) continue;
      if (next !== "j" && next !== "+") continue;
      checked++;
      const on = next === "+" || other.startsWith("^") ? "+." : "j.";
      const up = `${lined.slice(0, -1)}${lines - 1}k`;
      const way = `${reach}${other}${on.repeat(lines - 1)}${up}`;
      if (size(way) <= task.optimal)
        expect(typed(way), keys.join(" ")).not.toEqual(task.target);
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("types macros in the fewest keys", () => {
    expect(typed("5-qqgUwAp<Esc>+q2@q", QUEUE)).toEqual(
      typed("5kqq^gUwAp<Esc>jq2@q", QUEUE),
    );
    expect(typed("kqqgccxIre<Esc>jq3@q", WORDS)).toEqual(
      typed("kqqgcc^xIre<Esc>jq3@q", WORDS),
    );
    const base: GroupId[] = [
      "basic-movement",
      "line-positions",
      "insert-append",
      "macros",
    ];
    const selections: [GroupId[], Place][] = [
      [[...base, "case-operators", "word-motions", "indent"], QUEUE],
      [[...base, "single-chars", "commenting"], WORDS],
      [[...base, "single-chars", "indent"], C],
      [[...base, "delete-operator", "change-operator", "word-motions"], C],
    ];
    const starts = new Set<string>();
    for (const [groups, place] of selections) {
      const made = macros(groups, 40, place);
      expect(made.length).toBeGreaterThan(20);
      const { lines, language } = snippetOf(place);
      const options = practiceOptions("neovim", language);
      for (const { task, reach, edits, next } of made) {
        starts.add(`${reach.slice(-1)}${edits[0]?.charAt(0)}${next}`);
        const keys = task.hint.flatMap((s) => s.keys);
        const target = task.target.join("\n");
        const makes = (typing: readonly string[]) => {
          const done = typing.reduce(
            feed,
            createState(lines, place.start, options),
          );
          return done.mode === "normal" && done.lines.join("\n") === target;
        };
        expect(makes(keys), keys.join(" ")).toBe(true);
        // No key can be left out, whichever way it goes on to a line.
        const last = keys.lastIndexOf(next);
        const other = { j: "+", "+": "j", k: "-", "-": "k" }[next] ?? next;
        for (const typing of [keys, keys.with(last, other)])
          for (let n = 0; n < keys.length; n++)
            expect(makes(typing.toSpliced(n, 1)), keys.join(" ")).toBe(false);
      }
    }
    // Some start with the way to the first character of a line.
    expect([...starts].some((s) => /^[+-][^^].*[+-]$/.test(s))).toBe(true);
  });

  it("makes no macro that a blockwise insert or append beats", () => {
    expect(typed("6j3>><C-v>2j$Awor<Esc>", C)).toEqual(
      typed("6jqq>>Awor<Esc>jq2@q", C),
    );
    const groups: GroupId[] = [
      "basic-movement",
      "line-positions",
      "insert-append",
      "indent",
      "macros",
    ];
    // Those an indent and a block make in as few keys.
    const beaten = (made: readonly Made[]) =>
      made.filter((macro) => {
        const { task, reach, edits, lines } = macro;
        const other = edits.find((k) => k !== ">>") ?? "";
        if (edits.length !== 2 || !edits.includes(">>")) return false;
        const block = (key: string) => {
          const select = `<C-v>${lines - 1}${key}`;
          return other.startsWith("A")
            ? `${select}$${other}`
            : `^${select}${other}`;
        };
        return [
          `${onLines(">>", macro)}${block("j")}`,
          `${block(goesUp(macro) ? "k" : "j")}${lines}>>`,
        ].some((way) => {
          const keys = `${reach}${way}`;
          if (size(keys) > task.optimal) return false;
          return typed(keys, C).join("\n") === task.target.join("\n");
        });
      });
    expect(beaten(macros(groups, 60, C)).length).toBeGreaterThan(0);
    const blocks = macros([...groups, "visual-block"], 60, C);
    expect(blocks.length).toBeGreaterThan(0);
    expect(beaten(blocks).map(({ keys }) => keys.join(" "))).toEqual([]);
  });
});
