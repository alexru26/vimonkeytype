import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { PRACTICE_OPTIONS } from "@/tasks/movement";
import {
  createState,
  feedKeys,
  parseKeys,
  sameSelection,
  selectionOf,
  step,
  withSelection,
  type EditorState,
  type Selection,
} from "@/vim";
import { EditSolver, type EditPlan } from "./edit";
import { placedCursor } from "./movement";
import { SelectionSolver, type SelectionLimits } from "./selection";

const TYPICAL: GroupId[] = [
  "basic-movement",
  "word-motions",
  "delete-operator",
  "change-operator",
  "yank-put",
  "indent",
  "visual-char",
  "visual-line",
  "visual-block",
];

const LINES = CORPUS.find((s) => s.id === "ts-debounce")?.lines ?? [];
/** A target of no more than this many keys is solved exactly below. */
const LIMITS: SelectionLimits = { maxKeys: 10 };

function solverFor(groups: readonly GroupId[]): SelectionSolver {
  const allowed = allowedCommands(groups);
  return new SelectionSolver(
    new EditSolver(allowed, PRACTICE_OPTIONS),
    allowed,
    PRACTICE_OPTIONS,
  );
}

function stateAt(
  [line, col]: [number, number],
  lines: readonly string[] = LINES,
): EditorState {
  return createState(lines, { line, col }, PRACTICE_OPTIONS);
}

/** Types a plan's keys with only the selected commands. */
function play(
  plan: EditPlan,
  from: EditorState,
  groups: readonly GroupId[],
): EditorState {
  const allowed = allowedCommands(groups);
  let state = from;
  for (const key of plan.steps.flatMap((s) => s.keys)) {
    const result = step(state, key, (c) => allowed.has(c));
    expect(result.blocked).toBeNull();
    state = result.state;
  }
  return state;
}

/**
 * Solves for the selection `keys` makes from `at`, checks the plan makes the
 * same one, and returns its keys.
 */
function solveSelection(
  keys: string,
  at: [number, number],
  groups: readonly GroupId[] = TYPICAL,
  limits = LIMITS,
  from: Selection | null = null,
): string | null {
  const start = from ? withSelection(stateAt(at), from) : stateAt(at);
  const selection = selectionOf(feedKeys(stateAt(at), keys));
  if (!selection) throw new Error(`${keys} selects nothing`);
  const plan = solverFor(groups).select(
    LINES,
    { cursor: placedCursor(at[0], at[1]), selection: from },
    { selection, accepts: "exact" },
    limits,
  );
  if (!plan) return null;
  const end = selectionOf(play(plan, start, groups));
  expect(end && sameSelection(LINES, end, selection, 4)).toBe(true);
  return plan.steps.map((s) => s.keys.join("")).join(" ");
}

// A busy machine can take many times as long as an idle one.
const SLOW = { timeout: 60_000 };

describe("SelectionSolver.select", SLOW, () => {
  it("goes to an end of the region and selects to the other", () => {
    expect(solveSelection("vjjw", [0, 0])).toBe("v 2+");
    expect(solveSelection("jVjj", [0, 0])).toBe("j V 2j");
    expect(solveSelection("wwve", [3, 0])).toBe("2w v e");
    expect(solveSelection("j<C-v>jj", [4, 2])).toBe("j <C-v> 2j");
  });

  it("selects from whichever end is nearer", () => {
    // From below the lines, so upwards.
    expect(solveSelection("kkkkVjj", [8, 0])).toBe("2k V 2k");
  });

  it("uses a text object, which moves both ends", () => {
    const groups: GroupId[] = [...TYPICAL, "bracket-objects"];
    expect(solveSelection("vi{", [10, 9], groups)).toBe("v i{");
  });

  it("goes to the other end of a selection to fix it", () => {
    const groups: GroupId[] = [...TYPICAL, "visual-extras"];
    const from: Selection = {
      mode: "visual-line",
      anchor: { line: 4, col: 0 },
      cursor: { line: 8, col: 0 },
      toLineEnd: false,
    };
    expect(solveSelection("V6k", [8, 0], groups, LIMITS, from)).toBe("o 2k");
    // Without `o` the selection has to be made again.
    expect(solveSelection("V6k", [8, 0], TYPICAL, LIMITS, from)).toBe(
      "<Esc> V 6k",
    );
  });

  it("selects a block that ends short of the line ends with `$` and a move back", () => {
    const groups: GroupId[] = [...TYPICAL, "line-positions"];
    const block = (bottom: number, col: number): Selection => ({
      mode: "visual-block",
      anchor: { line: 10, col: 2 },
      cursor: { line: bottom, col },
      toLineEnd: false,
    });
    for (const [target, hint] of [
      [block(11, 16), "2l <C-v> 2$ 8h"],
      [block(12, 13), "2l <C-v> 3$ 5h"],
    ] as const) {
      const plan = solverFor(groups).select(
        LINES,
        { cursor: placedCursor(10, 0), selection: null },
        { selection: target, accepts: "exact" },
        LIMITS,
      );
      expect(plan?.steps.map((s) => s.keys.join("")).join(" ")).toBe(hint);
      if (!plan) continue;
      const end = selectionOf(play(plan, stateAt([10, 0]), groups));
      expect(end && sameSelection(LINES, end, target, 4)).toBe(true);
    }
  });

  it("gives up past the key limit", () => {
    expect(
      solveSelection("jjjVjj", [0, 0], TYPICAL, { maxKeys: 4 }),
    ).toBeNull();
  });

  it("finds nothing shorter by trying every key sequence", () => {
    const groups: GroupId[] = [
      "basic-movement",
      "visual-char",
      "visual-line",
      "visual-extras",
    ];
    const allowed = allowedCommands(groups);
    const lines = ["ab cd", "ef", "gh ij"];
    const solver = solverFor(groups);
    const start = createState(lines, { line: 1, col: 0 }, PRACTICE_OPTIONS);
    const keys = parseKeys("hjkl+-vVoO23");
    // Every selection within four keys, with the first length that makes it.
    const found: { selection: Selection; length: number }[] = [];
    let level = [start];
    for (let length = 1; length <= 4; length++) {
      const next = new Map<string, EditorState>();
      for (const state of level) {
        for (const key of keys) {
          const after = step(state, key, (c) => allowed.has(c)).state;
          const { mode, cursor, visual, pending, curswant } = after;
          // Hints do not count `v` and `V`.
          if ((key === "v" || key === "V") && state.pending.length > 0)
            continue;
          const id = JSON.stringify([
            mode,
            cursor,
            visual.anchor,
            visual.last,
            pending,
            curswant,
          ]);
          next.set(id, after);
          const selection = selectionOf(after);
          if (!selection || pending.length > 0) continue;
          if (
            !found.some((f) => sameSelection(lines, f.selection, selection, 4))
          )
            found.push({ selection, length });
        }
      }
      level = [...next.values()];
    }
    expect(found.length).toBeGreaterThan(20);
    for (const { selection, length } of found) {
      const plan = solver.select(
        lines,
        { cursor: placedCursor(1, 0), selection: null },
        { selection, accepts: "exact" },
        LIMITS,
      );
      expect(plan?.keystrokes, JSON.stringify(selection)).toBe(length);
    }
  });
});

describe("SelectionSolver.change", SLOW, () => {
  /** Solves for the change `keys` makes on the selection `select` makes. */
  function solveChange(
    select: string,
    commands: string[],
    at: [number, number],
    accepts: "exact" | "lines" | "line-ends" = "exact",
    put = "",
    lines: readonly string[] = LINES,
  ): string | null {
    const groups: GroupId[] = [...TYPICAL, "line-positions"];
    const selected = feedKeys(stateAt(at, lines), select);
    const selection = selectionOf(selected);
    if (!selection) throw new Error(`${select} selects nothing`);
    const target = feedKeys(selected, commands.join("") + put).lines;
    const plan = solverFor(groups).change(
      lines,
      placedCursor(at[0], at[1]),
      {
        goal: { selection, accepts },
        commands: commands.map((c) => parseKeys(c)),
        put: put !== "",
      },
      target,
      { maxKeys: 14 },
    );
    if (!plan) return null;
    expect(play(plan, stateAt(at, lines), groups).lines).toEqual(target);
    return plan.steps.map((s) => s.keys.join("")).join(" ");
  }

  it("makes the selection, then runs the command and types its text", () => {
    expect(solveChange("jVjj", ["d"], [0, 0])).toBe("j V 2j d");
    expect(solveChange("<C-v>jjj", ["I", "# <Esc>"], [4, 2])).toBe(
      "<C-v> 3j I # <Esc>",
    );
    expect(solveChange("Vjjj", ["c", "x<Esc>"], [4, 2])).toBe("V 3j c x<Esc>");
  });

  it("takes any selection of the lines when that is enough", () => {
    expect(solveChange("Vjj", [">"], [4, 2], "lines")).toMatch(/^[vV] 2j >$/);
  });

  it("appends to the end of every line of a block", () => {
    expect(solveChange("<C-v>jj$", ["A", ";<Esc>"], [4, 2], "line-ends")).toBe(
      "<C-v> 3$ A ;<Esc>",
    );
  });

  it("puts the text it took somewhere else", () => {
    expect(solveChange("Vjj", ["d"], [1, 0], "exact", "jp")).toBe("V 2j d j p");
  });

  it("deletes the same text a little before or after the region", () => {
    const lines = ["one", "", "two", "", "four"];
    // The blank line before "two" goes instead of the one after it.
    expect(solveChange("jVj", ["d"], [1, 0], "exact", "", lines)).toBe("V j d");
  });
});
