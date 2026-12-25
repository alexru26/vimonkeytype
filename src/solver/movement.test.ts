import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import { LONG_CORPUS } from "@/content/long";
import {
  COMMANDS,
  PRACTICE_GROUPS,
  allowedCommands,
  hintCountLimit,
  type GroupId,
} from "@/skills/catalog";
import {
  createState,
  flavorOptions,
  step,
  type EditorState,
  type Key,
  type NormalCommand,
} from "@/vim";
import {
  MovementSolver,
  bestByPosition,
  placedCursor,
  planTo,
  solveMove,
} from "./movement";

const ALL_MOVEMENT = PRACTICE_GROUPS.map((g) => g.id);

/**
 * The fewest keystrokes to each position, found by typing every key one at
 * a time into the real engine. Independent of the solver's command model.
 */
function bruteForce(
  lines: readonly string[],
  start: { line: number; col: number },
  groups: readonly GroupId[],
  depth: number,
): Map<string, number> {
  const allowed = allowedCommands(groups);
  // Hints never use aliases such as <Space> for `l`, nor counts past the
  // command's limit, so neither does this.
  let count = 0;
  const allows = (c: NormalCommand) =>
    allowed.has(c) &&
    COMMANDS[c].group !== null &&
    !COMMANDS[c].alias &&
    count <= hintCountLimit(c);
  const chars = new Set(lines.join(""));
  const keys: Key[] = [
    ..."123456789",
    ...[...allowed].flatMap((c) =>
      c.length === 2 && c.startsWith("g") ? ["g", c.charAt(1)] : [c],
    ),
    ...chars,
  ];
  const alphabet = [...new Set(keys)];
  const keyOf = (s: EditorState): string =>
    [
      s.cursor.line,
      s.cursor.col,
      s.setCurswant ? "s" : s.curswant,
      JSON.stringify(s.lastFind),
      s.pending.join(""),
    ].join("|");
  const best = new Map<string, number>();
  let frontier = [createState(lines, start)];
  const seen = new Set(frontier.map(keyOf));
  best.set(`${start.line}:${start.col}`, 0);
  for (let d = 1; d <= depth; d++) {
    const next: EditorState[] = [];
    for (const state of frontier) {
      for (const key of alphabet) {
        const digits = /^[1-9][0-9]*/.exec(state.pending.join(""));
        count = digits ? Number(digits[0]) : 0;
        const after = step(state, key, allows).state;
        const k = keyOf(after);
        if (seen.has(k)) continue;
        seen.add(k);
        next.push(after);
        if (after.pending.length === 0 && after.mode === "normal") {
          const pos = `${after.cursor.line}:${after.cursor.col}`;
          if (!best.has(pos)) best.set(pos, d);
        }
      }
    }
    frontier = next;
  }
  return best;
}

function solverDistances(
  lines: readonly string[],
  start: { line: number; col: number },
  groups: readonly GroupId[],
  depth: number,
): Map<string, number> {
  const solver = new MovementSolver(lines, allowedCommands(groups));
  const reached = solver.explore(placedCursor(start.line, start.col), depth);
  const out = new Map<string, number>();
  for (const [pos, key] of bestByPosition(reached)) {
    out.set(pos, reached.get(key)?.keystrokes ?? -1);
  }
  return out;
}

const SMALL_TEXTS: readonly (readonly string[])[] = [
  ["foo(bar, baz);", "  x = [1, 2];", "", "end. Next one."],
  ["a b", "ccc dd e", "", "", "fg h. I j"],
  ["if (x) {", "    y();", "}"],
];

const GROUP_SETS: readonly (readonly GroupId[])[] = [
  ["basic-movement"],
  ["basic-movement", "word-motions"],
  ["word-motions", "bigword-motions", "line-positions"],
  ["find-in-line", "basic-movement"],
  ["line-jumps", "matching-pair", "line-positions"],
  ["sentences-paragraphs", "basic-movement"],
];

// Each test explores whole texts; the performance bound has its own test.
describe("MovementSolver", { timeout: 60_000 }, () => {
  for (const [t, lines] of SMALL_TEXTS.entries()) {
    for (const groups of GROUP_SETS) {
      it(`matches a key-by-key brute force on text ${t} with ${groups.join(", ")}`, () => {
        const depth = 4;
        const starts = [
          { line: 0, col: 0 },
          { line: lines.length - 1, col: 0 },
          { line: 1, col: Math.min(3, (lines[1]?.length ?? 1) - 1) },
        ];
        for (const start of starts) {
          expect(solverDistances(lines, start, groups, depth)).toEqual(
            bruteForce(lines, start, groups, depth),
          );
        }
      });
    }
  }

  it("finds hints that reach the target when typed", () => {
    for (const snippet of CORPUS.slice(0, 6)) {
      const lines = snippet.lines;
      const solver = new MovementSolver(lines, allowedCommands(ALL_MOVEMENT));
      const start = placedCursor(Math.floor(lines.length / 2), 0);
      const reached = solver.explore(start, 6);
      const allowed = allowedCommands(ALL_MOVEMENT);
      for (const [pos, key] of bestByPosition(reached)) {
        const plan = planTo(reached, key);
        let state = createState(lines, { line: start.line, col: start.col });
        for (const s of plan.steps) {
          for (const k of s.keys) {
            const result = step(state, k, (c) => allowed.has(c));
            expect(result.blocked).toBeNull();
            state = result.state;
          }
        }
        expect(`${state.cursor.line}:${state.cursor.col}`).toBe(pos);
        expect(plan.keystrokes).toBe(
          plan.steps.reduce((n, s) => n + s.keys.length, 0),
        );
      }
    }
  });

  it("keeps the window for hints that scroll on a long text", () => {
    const lines = LONG_CORPUS[0]?.lines ?? [];
    const groups: GroupId[] = [
      "basic-movement",
      "line-jumps",
      "screen-scrolling",
      "search",
    ];
    const allowed = allowedCommands(groups);
    for (const flavor of ["neovim", "vim"] as const) {
      const options = flavorOptions({ flavor });
      const solver = new MovementSolver(lines, allowed, options);
      for (const [line, top] of [
        [40, 30],
        [5, 0],
        [70, 60],
      ] as const) {
        const reached = solver.explore(placedCursor(line, 3, top), 5);
        let screens = 0;
        for (const [pos, key] of bestByPosition(reached)) {
          const plan = planTo(reached, key);
          let state = createState(lines, { line, col: 3 }, options, top);
          for (const s of plan.steps) {
            for (const k of s.keys) {
              const result = step(state, k, (c) => allowed.has(c));
              expect(result.blocked).toBeNull();
              state = result.state;
            }
          }
          const where = `${flavor} ${line}/${top}: ${plan.steps.map((s) => s.keys.join("")).join(" ")}`;
          expect(`${state.cursor.line}:${state.cursor.col}`, where).toBe(pos);
          const node = reached.get(key);
          if (node?.state.topline !== undefined)
            expect(state.view.topline, where).toBe(node.state.topline);
          if (plan.steps.some((s) => s.group === "screen-scrolling")) screens++;
        }
        expect(screens).toBeGreaterThan(0);
      }
    }
  });

  it("goes where the engine does from every cell on a word", () => {
    const groups: GroupId[] = ["search", "line-jumps", "basic-movement"];
    const allowed = allowedCommands(groups);
    const { lines } = CORPUS.find((s) => s.id === "js-cart") ?? { lines: [] };
    const solver = new MovementSolver(lines, allowed);
    const seen = new Set<string>();
    lines.forEach((text, line) => {
      for (let col = 0; col < text.length; col += 2) {
        const reached = solver.explore(placedCursor(line, col), 3);
        for (const [pos, id] of bestByPosition(reached)) {
          const keys = planTo(reached, id).steps.flatMap((s) => s.keys);
          if (!keys.some((k) => "*#Gg".includes(k))) continue;
          let state = createState(lines, { line, col });
          for (const key of keys) state = step(state, key).state;
          const { cursor } = state;
          expect(
            `${cursor.line}:${cursor.col}`,
            `${line}:${col} ${keys.join("")}`,
          ).toBe(pos);
          for (const key of keys) seen.add(key);
        }
      }
    });
    for (const key of ["*", "#", "G", "g"]) expect(seen).toContain(key);
  });

  it("only uses the allowed groups", () => {
    const lines = CORPUS[0]?.lines ?? [];
    const solver = new MovementSolver(
      lines,
      allowedCommands(["word-motions", "line-jumps"]),
    );
    const reached = solver.explore(placedCursor(0, 0), 6);
    for (const key of bestByPosition(reached).values()) {
      for (const s of planTo(reached, key).steps) {
        expect(["word-motions", "line-jumps"]).toContain(s.group);
      }
    }
  });

  it("never hints a counted %", () => {
    const groups: GroupId[] = ["basic-movement", "matching-pair"];
    for (const snippet of CORPUS) {
      const lines = snippet.lines;
      const solver = new MovementSolver(lines, allowedCommands(groups));
      for (const line of [0, Math.floor(lines.length / 2)]) {
        const reached = solver.explore(placedCursor(line, 0), 6);
        for (const key of bestByPosition(reached).values()) {
          for (const s of planTo(reached, key).steps) {
            if (s.keys.at(-1) === "%") expect(s.keys).toEqual(["%"]);
          }
        }
      }
    }
  });

  it("prefers one counted command over repeating a key", () => {
    const solver = new MovementSolver(
      ["a", "b", "c"],
      allowedCommands(["basic-movement"]),
    );
    const plan = solveMove(solver, placedCursor(0, 0), { line: 2, col: 0 }, 4);
    expect(plan?.steps.map((s) => s.keys.join(""))).toEqual(["2j"]);
  });

  it("counts the iterated motions like the engine does", () => {
    // Iterating `w` must give what `{count}w` gives, from many starts.
    const allowed = allowedCommands(ALL_MOVEMENT);
    for (const snippet of CORPUS) {
      const lines = snippet.lines;
      for (const command of [
        "h",
        "j",
        "k",
        "l",
        "w",
        "b",
        "e",
        "ge",
        "W",
        "B",
        "E",
        "gE",
      ]) {
        for (let line = 0; line < lines.length; line += 3) {
          const keys = command.length === 2 ? command.split("") : [command];
          let iterated = createState(lines, { line, col: 0 });
          for (let count = 1; count <= 12; count++) {
            for (const k of keys)
              iterated = step(iterated, k, (c) => allowed.has(c)).state;
            let direct = createState(lines, { line, col: 0 });
            for (const k of [...String(count), ...keys]) {
              direct = step(direct, k, (c) => allowed.has(c)).state;
            }
            expect(
              direct.cursor,
              `${snippet.id} ${line} ${count}${command}`,
            ).toEqual(iterated.cursor);
          }
        }
      }
    }
  });

  it("explores a full snippet with every movement group quickly", () => {
    const lines = CORPUS.find((s) => s.id === "prose-alice")?.lines ?? [];
    const solver = new MovementSolver(lines, allowedCommands(ALL_MOVEMENT));
    const t0 = performance.now();
    const reached = solver.explore(placedCursor(5, 10), 8);
    const elapsed = performance.now() - t0;
    expect(bestByPosition(reached).size).toBeGreaterThan(500);
    // Catches a search gone exponential, not a slow machine: this takes a
    // few seconds on a fast one and over ten on a slow laptop.
    expect(elapsed).toBeLessThan(30_000);
    console.log(`explore: ${reached.size} states in ${elapsed.toFixed(0)}ms`);
  });
});
