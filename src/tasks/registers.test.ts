import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { EditSolver } from "@/solver/edit";
import { createState, step, type Position } from "@/vim";
import type { EditCandidate } from "./edit";
import { practiceOptions, randomStart } from "./movement";
import { seededRandom } from "./random";
import { MAX_REGISTER_KEYS, RegisterMaker } from "./registers";
import { resolveTask } from "./stream";

const OPTIONS = practiceOptions("neovim", "javascript");
const BASE: GroupId[] = ["basic-movement", "word-motions", "yank-put"];

interface Made {
  readonly task: EditCandidate;
  readonly keys: readonly string[];
  readonly lines: readonly string[];
  readonly snippetId: string;
  readonly language: string;
  readonly start: Position;
}

/** Tasks made on the short texts, each typed as hinted. */
function tasks(
  groups: readonly GroupId[],
  focus: "named-registers" | "insert-put",
  seeds: number,
  first = 1,
): Made[] {
  const allowed = allowedCommands(groups);
  const solver = new EditSolver(allowed, OPTIONS);
  const found: Made[] = [];
  for (let seed = first; seed < first + seeds; seed++) {
    const random = seededRandom(seed);
    const snippet = CORPUS[(seed * 7) % CORPUS.length];
    if (!snippet) continue;
    const { lines } = snippet;
    const start = randomStart(lines, random);
    const maker = new RegisterMaker(allowed, solver, random);
    const task =
      focus === "insert-put"
        ? maker.insertPut(snippet, lines, start)
        : maker.registers(lines, start);
    if (!task) continue;
    let state = createState(lines, start, OPTIONS);
    for (const key of task.hint.flatMap((s) => s.keys)) {
      const result = step(state, key, (c) => allowed.has(c));
      expect(result.blocked).toBeNull();
      state = result.state;
    }
    const keys = task.hint.map((s) => s.keys.join(""));
    expect(state.lines, keys.join(" ")).toEqual(task.target);
    expect(state.cursor).toEqual(task.end);
    expect(state.mode).toBe("normal");
    expect(task.optimal).toBe(task.hint.flatMap((s) => s.keys).length);
    expect(task.optimal).toBeLessThanOrEqual(MAX_REGISTER_KEYS);
    expect(task.groups).toContain(focus);
    for (const g of task.groups) expect(groups).toContain(g);
    found.push({
      task,
      keys,
      lines,
      snippetId: snippet.id,
      language: snippet.language,
      start,
    });
  }
  return found;
}

/**
 * Solves tasks again from other cursors and types those hints, which it
 * returns.
 */
function solveAgain(
  groups: readonly GroupId[],
  made: readonly Made[],
): string[] {
  const random = seededRandom(1);
  const hints: string[] = [];
  for (const { task, lines, snippetId, language, start } of made) {
    for (let n = 0; n < 4; n++) {
      const from = { ...randomStart(lines, random), topline: 0 };
      const again = resolveTask(
        groups,
        { ...task, lines, snippetId, language, start, topline: 0 },
        from,
      );
      if (!again) continue;
      let state = createState(lines, from, OPTIONS);
      for (const key of again.hint.flatMap((s) => s.keys))
        state = step(state, key).state;
      const hint = again.hint.map((s) => s.keys.join("")).join(" ");
      expect(state.lines, hint).toEqual(task.target);
      expect(state.cursor, hint).toEqual(again.end);
      hints.push(hint);
    }
  }
  expect(hints.length).toBeGreaterThan(0);
  return hints;
}

describe("RegisterMaker", { timeout: 300_000 }, () => {
  it("gathers words, and puts one in the place of two", () => {
    const made = tasks(
      [...BASE, "delete-operator", "named-registers"],
      "named-registers",
      14,
    );
    expect(made.length).toBeGreaterThan(5);
    const some = (pattern: RegExp) =>
      made.some(({ keys }) => keys.some((k) => pattern.test(k)));
    expect(some(/^"A/), "gather").toBe(true);
    expect(some(/^"0p$|^"_d/i), "replace").toBe(true);
  });

  it("scatters words, and gathers lines when nothing deletes", () => {
    const made = tasks(
      ["basic-movement", "yank-put", "named-registers"],
      "named-registers",
      20,
    );
    const some = (pattern: RegExp) =>
      made.some(({ keys }) => keys.some((k) => pattern.test(k)));
    expect(some(/^"Ayy$/), "gather").toBe(true);
    // Two words put in two places name one of them.
    expect(some(/^"ap$/i), "scatter").toBe(true);
  });

  it("never gathers words one yank would take", () => {
    const made = tasks([...BASE, "named-registers"], "named-registers", 10);
    let gathered = 0;
    for (const { task, keys, lines } of made) {
      if (!keys.some((k) => k.startsWith('"A'))) continue;
      gathered++;
      // The words put in, side by side, are nowhere in the text before.
      const before = lines.join("\n");
      const after = task.target.join("\n");
      let at = 0;
      while (before.charAt(at) === after.charAt(at)) at++;
      const size = after.length - before.length;
      // The same text can start a little earlier, where it repeats.
      const words = after.slice(at, at + size).trim();
      expect(before, keys.join(" ")).not.toContain(words);
    }
    expect(gathered).toBeGreaterThan(0);
  });

  it("makes insert-mode puts shorter than typing the word", () => {
    const made = tasks(
      [...BASE, "insert-append", "open-line", "insert-put"],
      "insert-put",
      24,
    );
    expect(made.length).toBeGreaterThan(3);
    for (const { keys, task, lines } of made) {
      const typed = keys.find((k) => k.includes("<C-r>")) ?? "";
      expect(typed).toMatch(/^[aAiIoO].*<C-r>".*<Esc>$/);
      const added = task.target.join("\n").length - lines.join("\n").length;
      expect(task.optimal).toBeLessThan(added + 2 + 5);
    }
  });

  it("repeats the right find, also when solved again", () => {
    const groups: GroupId[] = [
      "find-in-line",
      "line-jumps",
      "yank-put",
      "named-registers",
    ];
    const made = tasks(groups, "named-registers", 32);
    const repeats = made.filter(({ keys }) =>
      keys.some((k) => /^\d?[;,]$/.test(k)),
    );
    expect(repeats.length).toBeGreaterThan(0);
    solveAgain(groups, made);
  });

  it("repeats the right find around insert-mode puts", () => {
    const groups: GroupId[] = [
      "find-in-line",
      "word-motions",
      "yank-put",
      "insert-append",
      "insert-put",
    ];
    const hints = solveAgain(groups, tasks(groups, "insert-put", 30, 2670));
    expect(hints.some((h) => /(^| )\d?[;,] /.test(h))).toBe(true);
  });
});
