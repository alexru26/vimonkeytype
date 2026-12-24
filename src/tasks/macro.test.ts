import { describe, expect, it } from "vitest";
import { CORPUS, type Snippet } from "@/content/corpus";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { EditSolver } from "@/solver/edit";
import { createState, feedKeys, type Position } from "@/vim";
import type { EditCandidate } from "./edit";
import { MacroMaker } from "./macro";
import { practiceOptions } from "./movement";
import { seededRandom } from "./random";

interface Place {
  readonly id: string;
  readonly start: Position;
}

const PYTHON: Place = { id: "py-words", start: { line: 8, col: 64 } };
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
      lines: task.edits,
    });
  }
  return found;
}

const size = (keys: string) => keys.replace(/<[\w-]+>/g, "x").length;

describe("MacroMaker", { timeout: 120_000 }, () => {
  it("makes no macro where counts make the same edits in fewer keys", () => {
    expect(typed("k3gcc3>>")).toEqual(typed("kqqgcc>>jq2@q"));
    const made = macros(
      ["basic-movement", "insert-append", "indent", "commenting", "macros"],
      150,
    );
    expect(made.length).toBeGreaterThan(20);
    for (const { task, keys, reach, edits, lines } of made) {
      if (!edits.every((k) => k === ">>" || k === "gcc")) continue;
      // Comments go at the least indent of the lines a count takes, so
      // counts may make another text.
      const counted = `${reach}${edits.map((k) => `${lines}${k}`).join("")}`;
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
    for (const { task, keys, reach, edits, lines } of made) {
      const other = edits.find((k) => k !== ">>") ?? "";
      if (edits.length !== 2 || !edits.includes(">>")) continue;
      checked++;
      const passes = `${reach}${lines}>>${other}${"j.".repeat(lines - 1)}`;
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
    for (const { task, keys, reach, edits, lines } of made) {
      const other = edits.find((k) => k !== ">>" && k !== "gcc");
      const lined = edits.find((k) => k === ">>" || k === "gcc");
      if (edits.length !== 2 || !other || !lined) continue;
      checked++;
      const on = other.startsWith("^") ? "+." : "j.";
      const up = `${lined.slice(0, -1)}${lines - 1}k`;
      const way = `${reach}${other}${on.repeat(lines - 1)}${up}`;
      if (size(way) <= task.optimal)
        expect(typed(way), keys.join(" ")).not.toEqual(task.target);
    }
    expect(checked).toBeGreaterThan(0);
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
      made.filter(({ task, reach, edits, lines }) => {
        const other = edits.find((k) => k !== ">>") ?? "";
        if (edits.length !== 2 || !edits.includes(">>")) return false;
        const down = `<C-v>${lines - 1}j`;
        const block = other.startsWith("A")
          ? `${down}$${other}`
          : `^${down}${other}`;
        return [`${lines}>>${block}`, `${block}${lines}>>`].some((way) => {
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
