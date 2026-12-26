import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { PRACTICE_OPTIONS } from "@/tasks/movement";
import { createState, feedKeys, step } from "@/vim";
import { EditSolver, type EditPlan, type SolveLimits } from "./edit";
import { placedCursor } from "./movement";

const TYPICAL: GroupId[] = [
  "basic-movement",
  "word-motions",
  "delete-operator",
  "change-operator",
  "yank-put",
  "dot-repeat",
  "word-objects",
  "single-chars",
  "case-operators",
  "indent",
  "join",
];

const LINES = CORPUS.find((s) => s.id === "ts-debounce")?.lines ?? [];

/** Plays a plan with only the selected commands; returns the end state. */
function play(
  plan: EditPlan,
  lines: readonly string[],
  at: [number, number],
  groups: readonly GroupId[],
) {
  const allowed = allowedCommands(groups);
  let state = createState(lines, { line: at[0], col: at[1] }, PRACTICE_OPTIONS);
  for (const s of plan.steps) {
    for (const key of s.keys) {
      const result = step(state, key, (c) => allowed.has(c));
      expect(result.blocked).toBeNull();
      state = result.state;
    }
  }
  return state;
}

/**
 * Solves the change `keys` makes from `at`, checks the plan really makes
 * it, and returns the plan.
 */
function solveChange(
  keys: string,
  at: [number, number],
  limits: SolveLimits,
  groups: readonly GroupId[] = TYPICAL,
  lines: readonly string[] = LINES,
): EditPlan | null {
  const start = createState(
    lines,
    { line: at[0], col: at[1] },
    PRACTICE_OPTIONS,
  );
  const target = feedKeys(start, keys).lines;
  const solver = new EditSolver(allowedCommands(groups), PRACTICE_OPTIONS);
  const plan = solver.solve(
    solver.startState(lines, placedCursor(at[0], at[1])),
    target,
    limits,
  );
  if (!plan) return null;
  const end = play(plan, lines, at, groups);
  expect(end.lines).toEqual(target);
  expect(end.mode).toBe("normal");
  expect(end.cursor).toEqual({ line: plan.end.line, col: plan.end.col });
  expect(plan.steps.reduce((n, s) => n + s.keys.length, 0)).toBe(
    plan.keystrokes,
  );
  return plan;
}

const keysOf = (plan: EditPlan | null) =>
  plan?.steps.map((s) => s.keys.join("")).join(" ");

// Each solve explores the text from cold.
const SLOW = { timeout: 120_000 };

describe("EditSolver", SLOW, () => {
  it("finds the fewest keys for single changes", () => {
    const single = { maxKeys: 12, shape: "single" } as const;
    // Line 5 is "  wait: number,"; the cursor is on the w.
    expect(solveChange("x", [5, 2], single)?.keystrokes).toBe(1);
    expect(solveChange("dd", [5, 2], single)?.keystrokes).toBe(2);
    expect(solveChange("J", [5, 2], single)?.keystrokes).toBe(1);
    expect(solveChange(">>", [5, 2], single)?.keystrokes).toBe(2);
    expect(keysOf(solveChange("gUiw", [5, 2], single))).toBe("4~");
    expect(solveChange("wdw", [5, 2], single)?.keystrokes).toBe(3);
    expect(solveChange("ciwfoo<Esc>", [5, 2], single)?.keystrokes).toBe(6);
  });

  it("puts what it yanked or deleted", () => {
    const put = { maxKeys: 8, shape: "put" } as const;
    expect(keysOf(solveChange("ddp", [8, 4], put))).toBe("dd p");
    expect(solveChange("yyjp", [5, 2], put)?.keystrokes).toBe(4);
  });

  it("repeats a change with dot", () => {
    const plan = solveChange("ciwab<Esc>j.", [5, 2], {
      maxKeys: 9,
      shape: "repeat",
      maxEdits: 2,
    });
    expect(plan?.keystrokes).toBe(7);
    expect(plan?.steps.at(-1)?.keys).toEqual(["."]);
  });

  it("uses only the selected commands", () => {
    const groups: GroupId[] = ["basic-movement", "delete-operator"];
    const plan = solveChange(
      "wdw",
      [5, 2],
      { maxKeys: 8, shape: "single" },
      groups,
    );
    expect(plan).not.toBeNull();
    for (const s of plan?.steps ?? []) {
      for (const g of s.groups) expect(groups).toContain(g);
    }
  });

  it("finds a count that wraps to a nearer match", () => {
    // `2d*` goes two lines down, but `3d*` back to the start of the line.
    const lines = ["foo one two foo three", "foo and a long line", "more foo"];
    const solver = new EditSolver(new Set(["d", "*"]), PRACTICE_OPTIONS);
    const plan = solver.solve(
      solver.startState(lines, placedCursor(0, 12)),
      ["foo three", ...lines.slice(1)],
      { maxKeys: 4, shape: "single" },
    );
    expect(plan?.steps.flatMap((s) => s.keys).join("")).toBe("3d*");
  });

  it("gives up past the key limit", () => {
    expect(
      solveChange("ciwfoo<Esc>", [5, 2], { maxKeys: 5, shape: "single" }),
    ).toBeNull();
  });

  it("gives up past its run limit", () => {
    const limits = { maxKeys: 9, shape: "repeat", maxEdits: 2 } as const;
    const change = "ciwab<Esc>j.";
    expect(solveChange(change, [5, 2], limits)).not.toBeNull();
    expect(solveChange(change, [5, 2], { ...limits, maxRuns: 1 })).toBeNull();
  });

  it("prefers a group among plans of the fewest keys", () => {
    const lines = ["one", "two", "", "three"];
    const groups: GroupId[] = ["delete-operator", "sentence-objects"];
    const limits = { maxKeys: 4, shape: "single" } as const;
    expect(keysOf(solveChange("dap", [0, 0], limits, groups, lines))).toBe(
      "3dd",
    );
    expect(
      keysOf(
        solveChange(
          "dap",
          [0, 0],
          { ...limits, prefer: "sentence-objects" },
          groups,
          lines,
        ),
      ),
    ).toBe("dap");
  });
});
