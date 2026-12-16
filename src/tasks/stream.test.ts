import { describe, expect, it } from "vitest";
import { GROUPS, allowedCommands, type GroupId } from "@/skills/catalog";
import { createState, step, type EditorState } from "@/vim";
import { MAX_EDIT_KEYS, idleGroups } from "./edit";
import {
  MAX_KEYS,
  MIN_KEYS,
  PRACTICE_OPTIONS,
  TASKS_PER_TEXT,
} from "./movement";
import { seededRandom } from "./random";
import { TaskStream, resolveTask, taskDocument, workingGroups } from "./stream";
import { NoTaskError, type Task } from "./task";

/** Types the hint from `from` with only the selected commands. */
function playHint(
  task: Task,
  groups: readonly GroupId[],
  from = task.start,
  hint = task.hint,
): EditorState {
  const allowed = allowedCommands(groups);
  let state = createState(task.lines, from, PRACTICE_OPTIONS);
  for (const s of hint) {
    for (const key of s.keys) {
      const result = step(state, key, (c) => allowed.has(c));
      expect(result.blocked).toBeNull();
      state = result.state;
    }
  }
  return state;
}

function checkTask(task: Task, groups: readonly GroupId[]): void {
  expect(task.optimal).toBeGreaterThanOrEqual(MIN_KEYS);
  expect(task.optimal).toBeLessThanOrEqual(
    task.kind === "move" ? MAX_KEYS : MAX_EDIT_KEYS,
  );
  expect(task.hint.reduce((n, s) => n + s.keys.length, 0)).toBe(task.optimal);
  for (const g of task.groups) expect(groups).toContain(g);
  const end = playHint(task, groups);
  expect(end.mode).toBe("normal");
  expect(end.pending).toEqual([]);
  expect(end.cursor).toEqual(task.end);
  if (task.kind === "move") {
    expect(end.cursor).toEqual(task.target);
    expect(task.lines[task.target.line]?.charAt(task.target.col)).not.toBe(" ");
  } else {
    expect(end.lines).toEqual(task.target);
    expect(task.target).not.toEqual(task.lines);
  }
}

/** Checks a run of tasks chains: each starts where the last one ends. */
function checkChain(tasks: readonly Task[]): void {
  for (const [n, task] of tasks.entries()) {
    const previous = tasks[n - 1];
    if (!previous || task.snippetId !== previous.snippetId) continue;
    expect(task.start).toEqual(previous.end);
    expect(task.lines).toEqual(
      previous.kind === "edit" ? previous.target : previous.lines,
    );
  }
}

const MOVEMENT = GROUPS.filter((g) => g.category === "movement").map(
  (g) => g.id,
);
const EDITING = GROUPS.filter((g) => g.category !== "movement").map(
  (g) => g.id,
);

// Each new text costs the solvers a cold start of a second or more.
const SLOW = { timeout: 300_000 };

describe("TaskStream with movement", SLOW, () => {
  it("makes solvable tasks of 2 to 8 keys that chain from target to target", () => {
    const groups: GroupId[] = ["basic-movement", "word-motions"];
    const stream = new TaskStream(groups, seededRandom(1));
    const tasks: Task[] = [];
    for (let n = 0; n < 12; n++) {
      const task = stream.next();
      expect(task.kind).toBe("move");
      checkTask(task, groups);
      const previous = tasks.at(-1);
      if (previous && n % TASKS_PER_TEXT === 0) {
        expect(task.snippetId).not.toBe(previous.snippetId);
      }
      tasks.push(task);
    }
    checkChain(tasks);
  });

  it("gives every selected group its turn", () => {
    const groups: GroupId[] = [
      "basic-movement",
      "find-in-line",
      "line-jumps",
      "sentences-paragraphs",
    ];
    const stream = new TaskStream(groups, seededRandom(7));
    const used = new Set<GroupId>();
    for (let n = 0; n < 16; n++) {
      const task = stream.next();
      checkTask(task, groups);
      for (const g of task.groups) used.add(g);
    }
    expect([...used].sort()).toEqual([...groups].sort());
  });

  it("works with each movement group on its own", () => {
    for (const g of MOVEMENT) {
      const stream = new TaskStream([g], seededRandom(3));
      for (let n = 0; n < 3; n++) checkTask(stream.next(), [g]);
    }
  });

  it("mixes short and longer tasks", () => {
    // With every group selected nothing is more than 4 keys away, so this
    // uses fewer groups.
    const stream = new TaskStream(
      ["basic-movement", "word-motions"],
      seededRandom(11),
    );
    const lengths = new Set<number>();
    for (let n = 0; n < 30; n++) lengths.add(stream.next().optimal);
    expect(Math.min(...lengths)).toBeLessThanOrEqual(3);
    expect(Math.max(...lengths)).toBeGreaterThanOrEqual(5);
  });

  it("is the same for the same seed", () => {
    const groups = [...MOVEMENT, "delete-operator", "change-operator"] as const;
    const a = new TaskStream(groups, seededRandom(5));
    const b = new TaskStream(groups, seededRandom(5));
    for (let n = 0; n < 4; n++) expect(a.next()).toEqual(b.next());
  });

  it("refuses an empty selection", () => {
    expect(() => new TaskStream([], seededRandom(1))).toThrow(NoTaskError);
  });
});

describe("TaskStream with editing", SLOW, () => {
  it("makes edit tasks of each editing group with movement", () => {
    for (const g of workingGroups(EDITING)) {
      const groups: GroupId[] = [
        "basic-movement",
        "word-motions",
        "delete-operator",
        "insert-append",
        g,
      ];
      const stream = new TaskStream([g, ...groups], seededRandom(13));
      const tasks: Task[] = [];
      // Up to two rounds of turns, until the group's own turn uses it.
      const round = new Set([g, ...groups]).size;
      while (tasks.length < 2 * round) {
        const task = stream.next();
        checkTask(task, groups);
        tasks.push(task);
        if (task.groups.includes(g)) break;
      }
      checkChain(tasks);
      expect(tasks.at(-1)?.groups, g).toContain(g);
    }
  });

  it("places edits at the cursor without movement", () => {
    const groups: GroupId[] = [
      "delete-operator",
      "change-operator",
      "word-objects",
    ];
    const stream = new TaskStream(groups, seededRandom(17));
    const tasks: Task[] = [];
    for (let n = 0; n < 6; n++) {
      const task = stream.next();
      expect(task.kind).toBe("edit");
      checkTask(task, groups);
      tasks.push(task);
    }
    checkChain(tasks);
  });

  it("repeats a change with dot", () => {
    const groups: GroupId[] = ["word-motions", "delete-operator", "dot-repeat"];
    const stream = new TaskStream(groups, seededRandom(19));
    let repeated = false;
    for (let n = 0; n < 6; n++) {
      const task = stream.next();
      checkTask(task, groups);
      if (task.hint.some((s) => s.keys.includes("."))) repeated = true;
    }
    expect(repeated).toBe(true);
  });

  it("repeats indents on lines not yet changed", () => {
    // A repeat landing on a line an earlier indent changed has no plan, and
    // searching for one kept the next task waiting for many seconds.
    const groups: GroupId[] = ["dot-repeat", "indent", "basic-movement"];
    let repeats = 0;
    for (const seed of [1, 2]) {
      const stream = new TaskStream(groups, seededRandom(seed));
      for (let n = 0; n < 12; n++) {
        const task = stream.next();
        checkTask(task, groups);
        if (task.hint.some((s) => s.keys.includes("."))) repeats++;
      }
    }
    expect(repeats).toBeGreaterThan(0);
  });

  it("makes a text-object task on each of its turns with only delete", () => {
    const groups: GroupId[] = ["word-objects", "delete-operator"];
    const stream = new TaskStream(groups, seededRandom(7));
    let objects = 0;
    for (let n = 0; n < 8; n++) {
      const task = stream.next();
      checkTask(task, groups);
      expect(task.kind === "edit" && task.shape).toBe("single");
      if (task.groups.includes("word-objects")) objects++;
    }
    expect(objects).toBeGreaterThanOrEqual(4);
  });

  it("yanks a text object and puts it with only yank and put", () => {
    const groups: GroupId[] = ["word-objects", "yank-put"];
    const stream = new TaskStream(groups, seededRandom(5));
    let objects = false;
    for (let n = 0; n < 8; n++) {
      const task = stream.next();
      checkTask(task, groups);
      if (task.groups.includes("word-objects")) {
        objects = true;
        expect(task.kind === "edit" && task.shape).toBe("put");
      }
    }
    expect(objects).toBe(true);
  });

  it("leaves groups without their partners idle", () => {
    expect(
      idleGroups(["word-objects", "dot-repeat", "basic-movement"]),
    ).toEqual(["word-objects", "dot-repeat"]);
    expect(idleGroups(["insert-editing", "open-line"])).toEqual([]);
    expect(
      idleGroups(["dot-repeat", "word-objects", "yank-put", "basic-movement"]),
    ).toEqual(["dot-repeat"]);
    expect(idleGroups(["dot-repeat", "delete-operator"])).toEqual([
      "dot-repeat",
    ]);
    expect(
      idleGroups(["dot-repeat", "delete-operator", "basic-movement"]),
    ).toEqual([]);
    expect(idleGroups(["insert-editing", "delete-operator"])).toEqual([
      "insert-editing",
    ]);
    expect(() => new TaskStream(["word-objects"], seededRandom(1))).toThrow(
      NoTaskError,
    );
    const stream = new TaskStream(
      ["word-objects", "basic-movement"],
      seededRandom(1),
    );
    for (let n = 0; n < 3; n++) expect(stream.next().kind).toBe("move");
  });
});

describe("taskDocument", SLOW, () => {
  it("makes one text of chained tasks with different targets", () => {
    const groups: GroupId[] = ["basic-movement", "word-motions"];
    const tasks = taskDocument(groups, 25, seededRandom(2));
    expect(tasks).toHaveLength(25);
    const targets = new Set(
      tasks.map((t) =>
        t.kind === "move" ? `${t.target.line}:${t.target.col}` : "",
      ),
    );
    expect(targets.size).toBe(25);
    for (const task of tasks) {
      checkTask(task, groups);
      expect(task.snippetId).toBe(tasks[0]?.snippetId);
    }
    checkChain(tasks);
  });

  it("mixes edits into a document", () => {
    const groups: GroupId[] = ["word-motions", "delete-operator"];
    const tasks = taskDocument(groups, 6, seededRandom(4));
    expect(tasks.some((t) => t.kind === "edit")).toBe(true);
    for (const task of tasks) checkTask(task, groups);
    checkChain(tasks);
  });
});

describe("resolveTask", SLOW, () => {
  it("solves a task again from another cursor", () => {
    const groups: GroupId[] = [
      "basic-movement",
      "word-motions",
      "delete-operator",
    ];
    const stream = new TaskStream(groups, seededRandom(23));
    for (let n = 0; n < 4; n++) {
      const task = stream.next();
      const from = {
        line: task.start.line === 0 ? 1 : task.start.line - 1,
        col: 0,
      };
      const result = resolveTask(groups, task, from);
      expect(result).not.toBeNull();
      if (!result) continue;
      const end = playHint(task, groups, from, result.hint);
      expect(result.hint.reduce((k, s) => k + s.keys.length, 0)).toBe(
        result.optimal,
      );
      expect(end.cursor).toEqual(result.end);
      if (task.kind === "move") expect(end.cursor).toEqual(task.target);
      else expect(end.lines).toEqual(task.target);
    }
  });
});
