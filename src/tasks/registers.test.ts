import { describe, expect, it } from "vitest";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { EditSolver } from "@/solver/edit";
import { createState, step } from "@/vim";
import { practiceOptions } from "./movement";
import { seededRandom } from "./random";
import { RegisterMaker } from "./registers";

const GROUPS: GroupId[] = [
  "basic-movement",
  "word-objects",
  "delete-operator",
  "yank-put",
  "named-registers",
];

/** Lines whose last words end them, and whose last line is a long way down. */
const LINES = [
  "let alpha = one",
  "let beta = two",
  "let gamma = three",
  "let delta = four",
  "let epsilon = five",
  "let zeta = six",
  "let theta = seven",
];

const shape = (line: string) => line.replace(/\w+/g, "w");

describe("RegisterMaker", { timeout: 300_000 }, () => {
  it("puts what a register kept across a delete in its place", () => {
    const options = practiceOptions("neovim", "python");
    const allowed = allowedCommands(GROUPS);
    const solver = new EditSolver(allowed, options);
    const rivals = new EditSolver(
      allowedCommands(GROUPS.filter((g) => g !== "named-registers")),
      options,
    );
    // Puts after the cursor, where the delete left it before the gap.
    let atEnd = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const maker = new RegisterMaker(
        allowed,
        solver,
        rivals,
        seededRandom(seed),
      );
      const start = { line: 0, col: 0 };
      const task = maker.registers(LINES, start);
      if (!task) continue;
      const keys = task.hint.map((s) => s.keys.join(""));
      if (!keys.some((k) => k.startsWith('"_d') || k.startsWith('"0')))
        continue;
      let state = createState(LINES, start, options);
      for (const key of task.hint.flatMap((s) => s.keys))
        state = step(state, key, (c) => allowed.has(c)).state;
      expect(state.lines).toEqual(task.target);
      expect(task.target).toHaveLength(LINES.length);
      const changed = LINES.flatMap((line, i) =>
        line === task.target[i] ? [] : [i],
      );
      expect(changed, keys.join(" ")).toHaveLength(1);
      const i = changed[0] ?? 0;
      if (keys.some((k) => k.endsWith("iw"))) {
        expect(shape(task.target[i] ?? ""), keys.join(" ")).toBe(
          shape(LINES[i] ?? ""),
        );
      } else {
        expect(LINES).toContain(task.target[i]);
      }
      if (keys.at(-1)?.endsWith("p")) atEnd++;
    }
    expect(atEnd).toBeGreaterThan(0);
  });

  it("keeps nothing across a delete that putting over a selection beats", () => {
    const options = practiceOptions("neovim", "python");
    /** The deletes of the keep tasks made, by what they take and how. */
    const kept = (groups: GroupId[]): string[] => {
      const allowed = allowedCommands(groups);
      const solver = new EditSolver(allowed, options);
      const rivals = new EditSolver(
        allowedCommands(groups.filter((g) => g !== "named-registers")),
        options,
      );
      const found = new Set<string>();
      for (let seed = 1; seed <= 20; seed++) {
        const random = seededRandom(seed);
        const maker = new RegisterMaker(allowed, solver, rivals, random);
        const task = maker.registers(LINES, { line: 0, col: 0 });
        const keys = task?.hint.map((s) => s.keys.join("")) ?? [];
        const remove = keys.find((k) => /^("_)?d/.test(k));
        if (remove) found.add(remove);
      }
      return [...found].sort();
    };
    const base: GroupId[] = ["delete-operator", "yank-put", "named-registers"];
    const words: GroupId[] = [...base, "word-motions"];
    const lines: GroupId[] = [...base, "line-jumps"];
    expect(kept(words)).toEqual(['"_de', "de"]);
    expect(kept([...words, "visual-line"])).toEqual(['"_de', "de"]);
    expect(kept([...words, "visual-char"])).toEqual([]);
    expect(kept(lines)).toEqual(['"_dd', "dd"]);
    expect(kept([...lines, "visual-char"])).toEqual(['"_dd', "dd"]);
    expect(kept([...lines, "visual-line"])).toEqual([]);
  });
});
