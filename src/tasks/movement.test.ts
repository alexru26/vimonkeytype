import { describe, expect, it } from "vitest";
import {
  PRACTICE_GROUPS,
  allowedCommands,
  type GroupId,
} from "@/skills/catalog";
import { createState, step } from "@/vim";
import {
  MAX_KEYS,
  MIN_KEYS,
  MovementTaskStream,
  NoTaskError,
  PRACTICE_OPTIONS,
  TASKS_PER_TEXT,
  movementDocument,
  type MoveTask,
} from "./movement";
import { seededRandom } from "./random";

/** Types the hint from the task's start and returns where the cursor ends. */
function playHint(task: MoveTask, groups: readonly GroupId[]) {
  const allowed = allowedCommands(groups);
  let state = createState(task.lines, task.start, PRACTICE_OPTIONS);
  for (const s of task.hint) {
    for (const key of s.keys) {
      const result = step(state, key, (c) => allowed.has(c));
      expect(result.blocked).toBeNull();
      state = result.state;
    }
  }
  return state;
}

function checkTask(task: MoveTask, groups: readonly GroupId[]): void {
  expect(task.optimal).toBeGreaterThanOrEqual(MIN_KEYS);
  expect(task.optimal).toBeLessThanOrEqual(MAX_KEYS);
  expect(task.hint.reduce((n, s) => n + s.keys.length, 0)).toBe(task.optimal);
  for (const g of task.groups) expect(groups).toContain(g);
  const end = playHint(task, groups);
  expect(end.cursor).toEqual(task.target);
  expect(end.mode).toBe("normal");
  expect(task.lines[task.target.line]?.charAt(task.target.col)).not.toBe(" ");
}

const ALL = PRACTICE_GROUPS.map((g) => g.id);

// Each new text costs the solver a cold start of up to a second or so.
const SLOW = { timeout: 60_000 };

describe("MovementTaskStream", SLOW, () => {
  it("makes solvable tasks of 2 to 8 keys that chain from target to target", () => {
    const groups: GroupId[] = ["basic-movement", "word-motions"];
    const stream = new MovementTaskStream(groups, seededRandom(1));
    let previous: MoveTask | null = null;
    for (let n = 0; n < 12; n++) {
      const task = stream.next();
      checkTask(task, groups);
      if (previous && n % TASKS_PER_TEXT !== 0) {
        expect(task.snippetId).toBe(previous.snippetId);
        expect(task.start).toEqual(previous.target);
      }
      if (n % TASKS_PER_TEXT === 0 && previous) {
        expect(task.snippetId).not.toBe(previous.snippetId);
      }
      previous = task;
    }
  });

  it("gives every selected group its turn", () => {
    const groups: GroupId[] = [
      "basic-movement",
      "find-in-line",
      "line-jumps",
      "sentences-paragraphs",
    ];
    const stream = new MovementTaskStream(groups, seededRandom(7));
    const used = new Set<GroupId>();
    for (let n = 0; n < 16; n++) {
      const task = stream.next();
      checkTask(task, groups);
      for (const g of task.groups) used.add(g);
    }
    expect([...used].sort()).toEqual([...groups].sort());
  });

  it("works with each movement group on its own", () => {
    for (const g of ALL) {
      const stream = new MovementTaskStream([g], seededRandom(3));
      for (let n = 0; n < 3; n++) checkTask(stream.next(), [g]);
    }
  });

  it("mixes short and longer tasks", () => {
    // With every group selected nothing is more than 4 keys away, so this
    // uses fewer groups.
    const stream = new MovementTaskStream(
      ["basic-movement", "word-motions"],
      seededRandom(11),
    );
    const lengths = new Set<number>();
    for (let n = 0; n < 30; n++) lengths.add(stream.next().optimal);
    expect(Math.min(...lengths)).toBeLessThanOrEqual(3);
    expect(Math.max(...lengths)).toBeGreaterThanOrEqual(5);
  });

  it("is the same for the same seed", () => {
    const a = new MovementTaskStream(ALL, seededRandom(5));
    const b = new MovementTaskStream(ALL, seededRandom(5));
    for (let n = 0; n < 3; n++) expect(a.next()).toEqual(b.next());
  });

  it("refuses an empty selection", () => {
    expect(() => new MovementTaskStream([], seededRandom(1))).toThrow(
      NoTaskError,
    );
  });
});

describe("movementDocument", SLOW, () => {
  it("makes one text of chained tasks with different targets", () => {
    const groups: GroupId[] = ["basic-movement", "word-motions"];
    const tasks = movementDocument(groups, 25, seededRandom(2));
    expect(tasks).toHaveLength(25);
    const targets = new Set(
      tasks.map((t) => `${t.target.line}:${t.target.col}`),
    );
    expect(targets.size).toBe(25);
    for (const [n, task] of tasks.entries()) {
      checkTask(task, groups);
      expect(task.snippetId).toBe(tasks[0]?.snippetId);
      if (n > 0) expect(task.start).toEqual(tasks[n - 1]?.target);
    }
  });
});
