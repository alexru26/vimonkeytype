import { describe, expect, it } from "vitest";
import type { GroupId } from "@/skills/catalog";
import { parseKeys } from "@/vim";
import type { MoveTask } from "./movement";
import {
  addTasks,
  blockedMessage,
  currentTask,
  newSession,
  pressKey,
  results,
  tick,
  type Session,
  type TestConfig,
} from "./session";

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
    snippetId: lines === LINES ? "t" : "u",
    // Every task gets its own copy, as tasks sent from a worker do.
    lines: [...lines],
    start: { line: start[0], col: start[1] },
    target: { line: target[0], col: target[1] },
    hint: [],
    optimal: parseKeys(hint).length,
    groups,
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
      optimal: 2,
      keystrokes: 2,
      ms: 500,
      groups: ["word-motions"],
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

  it("names the group of a blocked command", () => {
    expect(
      blockedMessage({ command: "w", group: "word-motions", serial: 1 }),
    ).toBe("w is in word motions, which is not selected");
  });
});
