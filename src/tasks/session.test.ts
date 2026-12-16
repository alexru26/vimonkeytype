import { describe, expect, it } from "vitest";
import type { GroupId } from "@/skills/catalog";
import { parseKeys } from "@/vim";
import {
  addTasks,
  blockedMessage,
  currentTask,
  newSession,
  pressKey,
  resolved,
  results,
  staleHint,
  tick,
  type Session,
  type TestConfig,
} from "./session";
import type { EditTask, MoveTask } from "./task";

const LINES = ["one two three", "four five six"];
const GROUPS: GroupId[] = ["basic-movement", "word-motions"];

function task(
  start: [number, number],
  target: [number, number],
  hint: string,
  groups: GroupId[] = ["word-motions"],
  lines: readonly string[] = LINES,
): MoveTask {
  return {
    kind: "move",
    snippetId: lines === LINES ? "t" : "u",
    // Every task gets its own copy, as tasks sent from a worker do.
    lines: [...lines],
    start: { line: start[0], col: start[1] },
    target: { line: target[0], col: target[1] },
    end: { line: target[0], col: target[1] },
    hint: [],
    optimal: parseKeys(hint).length,
    groups,
  };
}

function edit(
  start: [number, number],
  target: readonly string[],
  end: [number, number],
  hint: string,
  lines: readonly string[] = LINES,
): EditTask {
  return {
    kind: "edit",
    snippetId: "t",
    lines: [...lines],
    start: { line: start[0], col: start[1] },
    target: [...target],
    end: { line: end[0], col: end[1] },
    hint: [{ keys: parseKeys(hint), groups: ["delete-operator"] }],
    optimal: parseKeys(hint).length,
    groups: ["delete-operator"],
    shape: "single",
    edits: 1,
  };
}

function type(session: Session, keys: string, at: number): Session {
  let s = session;
  for (const key of parseKeys(keys)) s = pressKey(s, key, at);
  return s;
}

const TASKS = [
  task([0, 0], [0, 8], "2w"),
  task([0, 8], [1, 0], "w"),
  task([1, 0], [1, 10], "2w"),
];

function ready(test: TestConfig = { mode: "goal", kind: "tasks", count: 3 }) {
  return addTasks(newSession(test, GROUPS, true), TASKS);
}

describe("session", () => {
  it("waits for tasks, then for the first key to start", () => {
    const empty = newSession({ mode: "time", seconds: 30 }, GROUPS, true);
    expect(empty.phase).toBe("loading");
    expect(pressKey(empty, "w", 0)).toBe(empty);
    const s = ready();
    expect(s.phase).toBe("ready");
    expect(s.editor?.cursor).toEqual({ line: 0, col: 0 });
    const started = pressKey(s, "w", 1000);
    expect(started.phase).toBe("running");
    expect(started.startedAt).toBe(1000);
  });

  it("records finished tasks and moves on from the target", () => {
    let s = type(ready(), "w", 1000);
    s = type(s, "w", 1500);
    expect(s.records).toHaveLength(1);
    expect(s.records[0]).toEqual({
      task: 0,
      kind: "move",
      optimal: 2,
      keystrokes: 2,
      ms: 500,
      groups: ["word-motions"],
      mistakes: 0,
    });
    expect(currentTask(s)).toBe(s.tasks[1]);
    expect(s.editor?.cursor).toEqual({ line: 0, col: 8 });
  });

  it("starts each task with a placed cursor", () => {
    // `$` remembers the end of line, which `j` would otherwise follow.
    const tasks = [task([0, 0], [0, 12], "$"), task([0, 12], [1, 12], "j")];
    let s = addTasks(
      newSession({ mode: "unlimited" }, [...GROUPS, "line-positions"], false),
      tasks,
    );
    s = type(s, "$", 0);
    expect(s.index).toBe(1);
    expect(s.editor?.setCurswant).toBe(true);
    s = type(s, "j", 10);
    expect(s.editor?.cursor).toEqual({ line: 1, col: 12 });
  });

  it("counts every key, blocked ones too, and ends a goal test", () => {
    let s = type(ready(), "llb2w", 0);
    expect(s.blocked).toBeNull();
    s = type(s, "$", 100);
    expect(s.blocked?.command).toBe("$");
    s = type(s, "w", 200);
    s = type(s, "2w", 300);
    expect(s.phase).toBe("finished");
    const r = results(s);
    expect(r.tasks).toBe(3);
    expect(r.keystrokes).toBe(5 + 1 + 1 + 2);
    expect(r.optimal).toBe(5);
    expect(r.efficiency).toBeCloseTo(5 / 9);
    expect(r.durationMs).toBe(300);
    expect(r.tasksPerMinute).toBeCloseTo(3 / (300 / 60000));
    expect(r.mistakes).toBe(0);
  });

  it("ends a time test when its time is up, keeping only finished tasks", () => {
    let s = ready({ mode: "time", seconds: 15 });
    s = type(s, "2w", 0);
    s = type(s, "l", 5000);
    expect(tick(s, 14_999).phase).toBe("running");
    const ended = tick(s, 15_000);
    expect(ended.phase).toBe("finished");
    expect(ended.endedAt).toBe(15_000);
    expect(results(ended).tasks).toBe(1);
    // A key after the deadline ends the test instead of counting.
    const late = pressKey(s, "w", 20_000);
    expect(late.phase).toBe("finished");
    expect(late.records).toHaveLength(1);
  });

  it("breaks results down by the groups the hints used", () => {
    const tasks = [
      task([0, 0], [0, 4], "w", ["word-motions"]),
      task([0, 4], [1, 4], "j", ["basic-movement"]),
    ];
    let s = addTasks(
      newSession({ mode: "goal", kind: "tasks", count: 2 }, GROUPS, false),
      tasks,
    );
    s = type(s, "w", 0);
    s = type(s, "kj", 1000);
    expect(results(s).byGroup).toEqual([
      { group: "basic-movement", tasks: 1, efficiency: 0.5, msPerTask: 1000 },
      { group: "word-motions", tasks: 1, efficiency: 1, msPerTask: 0 },
    ]);
  });

  it("switches to a new text with the next task", () => {
    const other = ["alpha beta", "gamma"];
    const tasks = [
      task([0, 0], [0, 4], "w"),
      task([1, 2], [0, 6], "kw", GROUPS, other),
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, GROUPS, false), tasks);
    s = type(s, "w", 0);
    expect(s.editor?.lines).toEqual(other);
    expect(s.editor?.cursor).toEqual({ line: 1, col: 2 });
  });

  it("waits for the next task when the queue runs dry", () => {
    let s = addTasks(newSession({ mode: "unlimited" }, GROUPS, false), [
      task([0, 0], [0, 4], "w"),
    ]);
    s = type(s, "w", 0);
    expect(currentTask(s)).toBeNull();
    s = addTasks(s, [task([0, 4], [0, 8], "w")]);
    expect(s.phase).toBe("running");
    expect(s.editor?.cursor).toEqual({ line: 0, col: 4 });
    s = type(s, "w", 10);
    expect(s.records).toHaveLength(2);
  });

  const EDITED = ["one two", "four five six"];
  const EDITING: GroupId[] = [...GROUPS, "delete-operator", "single-chars"];

  it("finishes an edit task when the text matches, wherever the cursor is", () => {
    const tasks = [
      edit([0, 0], EDITED, [0, 6], "wwhD"),
      task([0, 6], [1, 0], "j0", GROUPS, EDITED),
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, EDITING, true), tasks);
    s = type(s, "wwh", 0);
    expect(s.index).toBe(0);
    s = type(s, "D", 100);
    expect(s.index).toBe(1);
    expect(s.records[0]).toMatchObject({ kind: "edit", keystrokes: 4 });
    expect(s.editor?.lines).toEqual(EDITED);
    expect(s.editor?.cursor).toEqual({ line: 0, col: 6 });
    expect(s.resolving).toEqual([]);
  });

  it("counts a change that moves the text away from the target as a mistake", () => {
    const tasks = [edit([0, 0], EDITED, [0, 6], "wwhD")];
    let s = addTasks(newSession({ mode: "unlimited" }, EDITING, true), tasks);
    s = type(s, "x", 0);
    expect(s.mistakes).toBe(1);
    expect(s.mistakeSerial).toBe(1);
    // Undo steps back, which is no mistake.
    s = type(s, "u", 100);
    expect(s.mistakes).toBe(1);
    // A change towards the target is no mistake either.
    s = type(s, "wwhx", 200);
    expect(s.mistakes).toBe(1);
    s = type(s, "D", 300);
    expect(s.records[0]).toMatchObject({ mistakes: 1 });
  });

  it("counts no mistake for a change that leaves a task part done", () => {
    const repeated = ["three", "four five six"];
    const tasks = [edit([0, 0], repeated, [0, 0], "dw.")];
    const groups: GroupId[] = [...EDITING, "dot-repeat"];
    let s = addTasks(newSession({ mode: "unlimited" }, groups, true), tasks);
    s = type(s, "dw", 0);
    expect(s.editor?.lines).toEqual(["two three", "four five six"]);
    expect(s.mistakes).toBe(0);
    expect(s.mistakeSerial).toBe(0);
    s = type(s, ".", 100);
    expect(s.records[0]).toMatchObject({ mistakes: 0 });
  });

  it("counts no mistake for text taken out for a put", () => {
    const lines = [" const a = 1;", " const b = 2;"];
    const swapped = [" const b = 2;", " const a = 1;"];
    const tasks = [edit([0, 0], swapped, [1, 1], "ddp", lines)];
    const groups: GroupId[] = [...EDITING, "yank-put"];
    let s = addTasks(newSession({ mode: "unlimited" }, groups, true), tasks);
    s = type(s, "dd", 0);
    expect(s.editor?.lines).toEqual([" const b = 2;"]);
    expect(s.mistakes).toBe(0);
    s = type(s, "p", 100);
    expect(s.records[0]).toMatchObject({ mistakes: 0 });
  });

  it("counts a deletion of text the target keeps where it is", () => {
    const tasks = [edit([0, 0], EDITED, [0, 6], "wwhD")];
    const groups: GroupId[] = [...EDITING, "yank-put"];
    let s = addTasks(newSession({ mode: "unlimited" }, groups, true), tasks);
    s = type(s, "jdd", 0);
    expect(s.editor?.lines).toEqual(["one two three"]);
    expect(s.mistakes).toBe(1);
  });

  it("counts any change in a move task as a mistake, once per change", () => {
    let s = addTasks(newSession({ mode: "unlimited" }, EDITING, true), TASKS);
    s = type(s, "3x", 0);
    expect(s.mistakes).toBe(1);
    s = type(s, "u", 100);
    expect(s.mistakes).toBe(1);
  });

  it("starts each task fresh: no undo or registers from the last", () => {
    const groups: GroupId[] = [...EDITING, "yank-put"];
    const tasks = [
      edit([0, 0], EDITED, [0, 6], "wwhD"),
      task([0, 6], [1, 0], "j0", GROUPS, EDITED),
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, groups, true), tasks);
    s = type(s, "wwhD", 0);
    s = type(s, "up", 100);
    expect(s.editor?.lines).toEqual(EDITED);
  });

  it("solves a task again when the cursor starts it elsewhere", () => {
    const tasks = [
      // Made to end on 0:5, which no way of making the change does.
      edit([0, 0], EDITED, [0, 5], "wwhD"),
      task([0, 5], [1, 5], "j", GROUPS, EDITED),
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, EDITING, true), tasks);
    s = type(s, "wwhD", 0);
    expect(s.index).toBe(1);
    expect(s.editor?.cursor).toEqual({ line: 0, col: 6 });
    expect(s.resolving).toEqual([{ index: 1, from: { line: 0, col: 6 } }]);
    expect(staleHint(s)).toEqual(s.resolving[0]);
    const result = {
      hint: [{ keys: parseKeys("jh"), groups: ["basic-movement" as GroupId] }],
      optimal: 2,
      groups: ["basic-movement" as GroupId],
      end: { line: 1, col: 5 },
    };
    // An answer for another cursor changes nothing.
    expect(resolved(s, 1, { line: 0, col: 3 }, result)).toBe(s);
    // The task finished before the answer came: its record is fixed.
    s = type(s, "kjh", 100);
    expect(s.records[1]).toMatchObject({ optimal: 1, keystrokes: 3 });
    s = resolved(s, 1, { line: 0, col: 6 }, result);
    expect(s.records[1]).toMatchObject({ optimal: 2, keystrokes: 3 });
    expect(s.resolving).toEqual([]);
  });

  it("takes in a task solved again", () => {
    const tasks = [
      edit([0, 0], EDITED, [0, 5], "wwhD"),
      task([0, 5], [1, 5], "j", GROUPS, EDITED),
    ];
    let s = addTasks(newSession({ mode: "unlimited" }, EDITING, true), tasks);
    s = type(s, "wwhD", 0);
    const result = {
      hint: [{ keys: parseKeys("jh"), groups: ["basic-movement" as GroupId] }],
      optimal: 2,
      groups: ["basic-movement" as GroupId],
      end: { line: 1, col: 5 },
    };
    s = resolved(s, 1, { line: 0, col: 6 }, result);
    expect(staleHint(s)).toBeNull();
    expect(currentTask(s)).toMatchObject({
      start: { line: 0, col: 6 },
      optimal: 2,
    });
    s = type(s, "jh", 100);
    expect(s.records[1]).toMatchObject({ optimal: 2, keystrokes: 2 });
  });

  it("names the group of a blocked command", () => {
    expect(
      blockedMessage({ command: "w", group: "word-motions", serial: 1 }),
    ).toBe("w is in word motions, which is not selected");
  });
});
