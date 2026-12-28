import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { placedCursor } from "@/solver/movement";
import { practiceOptions } from "@/tasks/movement";
import { pick, seededRandom } from "@/tasks/random";
import {
  createState,
  feedKeys,
  parseKeys,
  step,
  type EditorState,
  type Key,
} from "@/vim";
import { EditSolver, type EditPlan, type SolveLimits } from "./edit";

const GROUPS: GroupId[] = [
  "surround",
  "word-motions",
  "bigword-motions",
  "line-positions",
  "find-in-line",
  "word-objects",
  "quote-objects",
  "bracket-objects",
  "tag-objects",
];
const LIMITS: SolveLimits = { maxKeys: 14, shape: "single" };
const OPTIONS = practiceOptions("neovim", "javascript", ["surround"]);

function solverFor(groups: readonly GroupId[]): EditSolver {
  return new EditSolver(allowedCommands(groups), OPTIONS);
}

/** Solves the change from `start` to `target`, checking the plan makes it. */
function solve(
  solver: EditSolver,
  start: EditorState,
  target: readonly string[],
  limits = LIMITS,
): EditPlan | null {
  const { line, col } = start.cursor;
  const from = solver.startState(start.lines, placedCursor(line, col));
  const plan = solver.solve(from, target, limits);
  if (!plan) return null;
  const end = plan.steps
    .flatMap((s) => s.keys)
    .reduce((state, key) => step(state, key).state, start);
  expect(end.lines).toEqual(target);
  expect(end.mode).toBe("normal");
  expect(end.cursor).toEqual({ line: plan.end.line, col: plan.end.col });
  return plan;
}

/** The hint for the change `keys` makes on `lines` from the first cell. */
function hint(
  lines: readonly string[],
  keys: string,
  groups: readonly GroupId[] = GROUPS,
  limits = LIMITS,
): string | undefined {
  const start = createState(lines, { line: 0, col: 0 }, OPTIONS);
  const target = feedKeys(start, keys).lines;
  return solve(solverFor(groups), start, target, limits)
    ?.steps.map((s) => s.keys.join(""))
    .join(" ");
}

describe("surround hints", () => {
  it.each([
    ["ysiw)", ["one two"], "yse)"],
    ["wysiw(", ["one two three"], "w yse("],
    ["ys2w]", ["one two three"], "ys2w]"],
    ['yss"', ["one two three four"], 'yss"'],
    ["ds)", ["f(one)"], "ds)"],
    ["cs\"'", ['say "one"'], "cs\"'"],
    ["cs)tb<CR>", ["say (one)"], "cs)tb<CR>"],
    ["cstem<CR>", ["<b>one</b>"], "cstem<CR>"],
    ["dst", ["<b>one</b>"], "dst"],
    ["dsf", ["say len(one)"], "dsf"],
    ["2ds)", ["say ((one))"], "2ds)"],
  ])("finds %s", (keys, lines, want) => {
    const found = hint(lines, keys);
    expect(found?.length).toBe(want.length);
    expect(found).toMatch(/[dyc]s/);
  });

  it("works with no other skill", () => {
    expect(hint(["one two"], "yss)", ["surround"])).toBe("yss)");
    expect(hint(['say "one"'], 'ds"', ["surround"])).toBe('ds"');
  });

  it("repeats a surround with .", () => {
    const groups: GroupId[] = ["surround", "word-motions", "dot-repeat"];
    const repeated = (lines: string[], keys: string) =>
      hint(lines, keys, groups, { ...LIMITS, shape: "repeat" });
    expect(repeated(["one two three"], "yse)3w.")).toMatch(
      /^yse\) .* \.$|^w yse\) .* \.$/,
    );
    expect(repeated(["(one) (two)"], "ds).")).toMatch(/^(2ds\)|ds\) \.)$/);
  });

  it("only uses surrounds when they are chosen", () => {
    expect(hint(["one two"], "ysiw)", ["word-motions"])).toBeUndefined();
  });

  // Every surround typed by hand is a way to make its change, so the hint
  // for that change never takes more keys.
  it(
    "never takes longer than a surround typed at random",
    {
      timeout: 120_000,
    },
    () => {
      const random = seededRandom(11);
      const solvers = new Map<string, EditSolver>();
      const names = ["em", "len", "wrap"];
      const added = parseKeys(`)(}{]["'\`*-tf`);
      const old = parseKeys(")}{]\"'`tf");
      const operands = ["s", "w", "e", "b", "E", "$", "iw", "aW", 'i"', "a("];
      operands.push("i{", "it", "at", "2w", "3e", "2iw");
      let checked = 0;
      while (checked < 80) {
        const snippet = pick(random, CORPUS);
        const line = Math.floor(random() * snippet.lines.length);
        const text = snippet.lines[line] ?? "";
        const col = Math.floor(random() * text.length);
        if (!/\S/.test(text.charAt(col))) continue;
        const add = (): Key[] => {
          const key = pick(random, added);
          const named = key === "t" || key === "f";
          return named ? [key, ...pick(random, names), "<CR>"] : [key];
        };
        const roll = random();
        const command =
          roll < 0.5
            ? ["y", "s", ...pick(random, operands), ...add()]
            : roll < 0.75
              ? ["d", "s", pick(random, old)]
              : ["c", "s", pick(random, old.slice(0, -2)), ...add()];
        const start = createState(snippet.lines, { line, col }, OPTIONS);
        let state = start;
        let early = false;
        for (const [n, key] of command.entries()) {
          // Nothing was found, and the keys left run as other commands.
          if (n > 0 && state.mode === "normal" && state.pending.length === 0)
            early = true;
          state = step(state, key).state;
        }
        if (early || !surroundsText(start, state)) continue;
        const solver = solvers.get(snippet.id) ?? solverFor(GROUPS);
        solvers.set(snippet.id, solver);
        const plan = solve(solver, start, state.lines);
        const label = `${snippet.id} ${line}:${col} ${command.join("")}`;
        expect(plan?.keystrokes ?? Infinity, label).toBeLessThanOrEqual(
          command.length,
        );
        checked++;
      }
    },
  );
});

/**
 * Whether the text changed, and has the new delimiters around some of it.
 * Around nothing the plugin puts the right one first, which no hint does, and
 * a function name right after a word is not looked for.
 */
function surroundsText(before: EditorState, after: EditorState): boolean {
  return (
    after.mode === "normal" &&
    after.lines.length === before.lines.length &&
    after.lines.some((line, n) => line !== before.lines[n]) &&
    !/\)\(|\}\{|\]\[|""|''|``|\*\*|--|\) +\(|\} +\{|\] +\[|\w(em|len|wrap)\(/.test(
      after.lines.join("\n"),
    )
  );
}
