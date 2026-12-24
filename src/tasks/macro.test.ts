import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { EditSolver } from "@/solver/edit";
import { createState, feedKeys } from "@/vim";
import type { EditCandidate } from "./edit";
import { MacroMaker } from "./macro";
import { practiceOptions } from "./movement";
import { seededRandom } from "./random";

const OPTIONS = practiceOptions("neovim", "python");

const LINES = CORPUS.find((s) => s.id === "py-words")?.lines ?? [];
const START = { line: 8, col: 64 };

const typed = (keys: string) =>
  feedKeys(createState(LINES, START, OPTIONS), keys).lines;

interface Made {
  readonly task: EditCandidate;
  readonly keys: readonly string[];
  /** The way to the first line, and the edits made on each. */
  readonly reach: string;
  readonly edits: readonly string[];
  readonly lines: number;
}

/** Macro tasks made on `py-words`. */
function macros(groups: GroupId[], seeds: number): Made[] {
  const allowed = allowedCommands(groups);
  const solver = new EditSolver(allowed, OPTIONS);
  const snippet = CORPUS.find((s) => s.id === "py-words");
  if (!snippet) throw new Error("No such text");
  const found: Made[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    const maker = new MacroMaker(allowed, solver, seededRandom(seed));
    const task = maker.make(snippet, LINES, START);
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

const size = (keys: string) => keys.replace(/<\w+>/g, "x").length;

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
});
