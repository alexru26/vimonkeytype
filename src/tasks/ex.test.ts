import { describe, expect, it } from "vitest";
import { CORPUS } from "@/content/corpus";
import { allowedCommands, type GroupId } from "@/skills/catalog";
import { EditSolver } from "@/solver/edit";
import { createState, step } from "@/vim";
import type { EditCandidate } from "./edit";
import { ExMaker, MAX_EX_KEYS } from "./ex";
import { practiceOptions } from "./movement";
import { seededRandom } from "./random";

interface Made {
  readonly task: EditCandidate;
  readonly keys: string;
  readonly lines: readonly string[];
}

/** Ex tasks for `focus`, one from each of the first texts. */
function make(focus: GroupId, groups: GroupId[], count = 40): Made[] {
  const allowed = allowedCommands(groups);
  const found: Made[] = [];
  for (let seed = 0; seed < count; seed++) {
    const snippet = CORPUS[seed % CORPUS.length];
    if (!snippet) continue;
    const options = practiceOptions("neovim", snippet.language);
    const maker = new ExMaker(
      allowed,
      new EditSolver(allowed, options),
      seededRandom(seed),
    );
    const { lines } = snippet;
    const start = { line: seed % lines.length, col: 0 };
    const task = maker.make(snippet, lines, start, focus);
    if (!task) continue;
    let state = createState(lines, start, options);
    for (const key of task.hint.flatMap((s) => s.keys)) {
      const result = step(state, key, (c) => allowed.has(c));
      expect(result.blocked).toBeNull();
      state = result.state;
    }
    expect(state.lines).toEqual(task.target);
    expect(state.cursor).toEqual(task.end);
    expect(task.target).not.toEqual(lines);
    expect(task.optimal).toBeLessThanOrEqual(MAX_EX_KEYS);
    for (const g of task.groups) expect(groups).toContain(g);
    const keys = task.hint.flatMap((s) => s.keys).join("");
    found.push({ task, keys, lines });
  }
  return found;
}

const commands = (made: Made[]) => new Set(made.map((m) => m.task.ex?.command));

describe("ExMaker", { timeout: 60_000 }, () => {
  it("asks for :s, on one line, some and all of them", () => {
    const made = make("substitute", ["substitute"], 80);
    expect(made.length).toBeGreaterThan(60);
    expect(commands(made)).toEqual(new Set([":s"]));
    expect(made.some((m) => m.keys.startsWith(":%s"))).toBe(true);
    expect(made.some((m) => /^:[^%]*,.*s/.test(m.keys))).toBe(true);
    expect(made.some((m) => m.keys.endsWith("/g<CR>"))).toBe(true);
  });

  it("repeats a :s with & on lines that are apart", () => {
    const groups: GroupId[] = ["substitute", "basic-movement"];
    const made = make("substitute", groups, 80);
    expect(made.some((m) => /<CR>.*&/.test(m.keys))).toBe(true);
  });

  it("asks for each line operation", () => {
    const made = make("ex-lines", ["ex-lines"], 80);
    expect(commands(made)).toEqual(new Set([":d", ":m", ":t", ":>", ":<"]));
  });

  it("deletes with :g and :v without other skills", () => {
    const made = make("ex-global", ["ex-global"], 60);
    expect(commands(made)).toEqual(new Set([":g", ":v"]));
    for (const { keys, task, lines } of made) {
      expect(keys).toMatch(/d<CR>$/);
      expect(lines.length - task.target.length).toBeGreaterThan(1);
    }
  });

  it("runs the other ex commands selected with :g", () => {
    const groups: GroupId[] = ["ex-global", "ex-lines", "substitute"];
    const made = make("ex-global", groups, 80);
    const used = new Set(made.flatMap((m) => m.task.groups));
    expect(used).toEqual(new Set(groups));
  });

  it("runs the edits selected over ranges with :norm", () => {
    for (const edit of [
      "insert-append",
      "single-chars",
      "case-operators",
      "increment",
      "commenting",
    ] as const) {
      const made = make("ex-normal", ["ex-normal", edit]);
      expect(made.length, edit).toBeGreaterThan(5);
      expect(commands(made)).toEqual(new Set([":norm"]));
      for (const { task, lines } of made) {
        expect(task.groups).toContain(edit);
        const changed = lines.filter((text, i) => text !== task.target[i]);
        expect(changed.length).toBeGreaterThan(1);
      }
    }
  });

  it("makes nothing for :norm without an edit to run", () => {
    expect(make("ex-normal", ["ex-normal"], 5)).toEqual([]);
  });
});
