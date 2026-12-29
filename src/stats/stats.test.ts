import { describe, expect, it } from "vitest";
import type { GroupId } from "@/skills/catalog";
import type { TaskRecord, TestConfig } from "@/tasks/session";
import { bestLike, configKey, personalBests } from "./bests";
import { pace, skillTrends } from "./progress";
import { readRecord, readRecords, testName, type ResultRecord } from "./record";

const TIME: TestConfig = { mode: "time", seconds: 30 };

function task(over: Partial<TaskRecord> = {}): TaskRecord {
  return {
    task: 0,
    kind: "move",
    optimal: 2,
    keystrokes: 4,
    ms: 1000,
    groups: ["word-motions"],
    mistakes: 0,
    ...over,
  };
}

function record(
  day: number,
  tpm: number,
  over: Partial<ResultRecord> = {},
): ResultRecord {
  return {
    schema: 1,
    date: new Date(Date.UTC(2026, 0, day)).toISOString(),
    test: TIME,
    groups: ["basic-movement", "word-motions"],
    hints: true,
    flavor: "neovim",
    results: {
      tasks: 1,
      durationMs: 30_000,
      tasksPerMinute: tpm,
      efficiency: 0.5,
      keystrokes: 4,
      optimal: 2,
      msPerTask: 1000,
      mistakes: 0,
      byGroup: [],
    },
    tasks: [task()],
    ...over,
  };
}

describe("readRecords", () => {
  it("reads back what was stored, oldest first", () => {
    const [a, b] = [record(1, 10), record(2, 20)];
    const stored: unknown = JSON.parse(JSON.stringify([b, a]));
    expect(readRecords(stored as unknown[])).toEqual([a, b]);
  });

  it("leaves out what cannot be read, and skills it does not know", () => {
    const good = record(1, 10);
    expect(
      readRecords([
        null,
        "x",
        { ...good, schema: 2 },
        { ...good, date: "yesterday" },
        { ...good, test: { mode: "time" } },
        { ...good, results: { ...good.results, tasksPerMinute: "fast" } },
        { ...good, results: { ...good.results, durationMs: -1 } },
        { ...good, tasks: [{ ms: 1 }] },
        { ...good, flavor: "emacs" },
      ]),
    ).toEqual([]);
    const groups = ["word-motions", "telepathy"];
    expect(readRecord({ ...good, groups })?.groups).toEqual(["word-motions"]);
  });
});

describe("testName", () => {
  it("names each kind of test", () => {
    expect(testName(TIME)).toBe("time 30");
    expect(testName({ mode: "goal", kind: "tasks", count: 40 })).toBe(
      "goal 40",
    );
    expect(testName({ mode: "goal", kind: "document", count: 25 })).toBe(
      "document 25",
    );
    expect(testName({ mode: "unlimited" })).toBe("unlimited");
  });
});

describe("personal bests", () => {
  it("are kept apart by test, skills, flavor and hints", () => {
    const base = record(1, 10);
    const others = [
      record(1, 10, { test: { mode: "time", seconds: 60 } }),
      record(1, 10, { groups: ["word-motions"] }),
      record(1, 10, { flavor: "vim" }),
      record(1, 10, { hints: false }),
    ];
    const keys = [base, ...others].map(configKey);
    expect(new Set(keys).size).toBe(keys.length);
    // The order of the skills does not matter, nor do ones Vim does not have.
    const groups: GroupId[] = ["word-motions", "basic-movement"];
    expect(configKey({ ...base, groups })).toBe(configKey(base));
    expect(
      configKey({ ...base, flavor: "vim", groups: [...groups, "surround"] }),
    ).toBe(configKey({ ...base, flavor: "vim" }));
  });

  it("take the fastest, then the most efficient, then the first", () => {
    const slow = record(1, 10);
    const fast = record(2, 20);
    const again = record(3, 20);
    const clean = record(4, 20, {
      results: { ...fast.results, efficiency: 0.9 },
    });
    expect(personalBests([slow, fast, again])).toMatchObject([
      { record: fast, tests: 3 },
    ]);
    expect(bestLike([slow, fast, clean, again], slow)).toBe(clean);
    expect(bestLike([slow], record(2, 5, { hints: false }))).toBeNull();
  });
});

describe("pace", () => {
  it("covers the last tasks at each point, from the third on", () => {
    const tasks = [1, 2, 3, 4, 5, 6].map((s) => task({ ms: s * 1000 }));
    const points = pace(tasks);
    expect(points.map((p) => p.ms)).toEqual([6000, 10000, 15000, 21000]);
    // Three tasks in 6 seconds, and at the end five in 20.
    expect(points[0]?.tasksPerMinute).toBeCloseTo(30);
    expect(points.at(-1)?.tasksPerMinute).toBeCloseTo(15);
    expect(points[0]?.efficiency).toBe(0.5);
    expect(pace(tasks.slice(0, 2))).toEqual([]);
  });
});

describe("skillTrends", () => {
  const test = (day: number, ms: number, groups: GroupId[]): ResultRecord =>
    record(day, 10, { tasks: [task({ ms, groups })] });

  it("compares the last tests of a skill with as many before", () => {
    const trends = skillTrends([
      test(1, 4000, ["word-motions"]),
      test(2, 4000, ["word-motions", "delete-operator"]),
      test(3, 2000, ["word-motions"]),
      test(4, 1000, ["word-motions"]),
    ]);
    expect(trends.map((t) => t.group)).toEqual([
      "word-motions",
      "delete-operator",
    ]);
    const [words, deletes] = trends;
    expect(words?.points.map((p) => p.msPerTask)).toEqual([
      4000, 4000, 2000, 1000,
    ]);
    expect(words?.recent.msPerTask).toBe(1500);
    expect(words?.earlier?.msPerTask).toBe(4000);
    // One test is too few to compare.
    expect(deletes).toMatchObject({ tasks: 1, earlier: null });
  });

  it("weighs tests by their tasks and keys", () => {
    const [trend] = skillTrends([
      record(1, 1, {
        tasks: [
          task({ optimal: 2, keystrokes: 2 }),
          task({ optimal: 2, keystrokes: 6 }),
        ],
      }),
    ]);
    expect(trend?.recent.efficiency).toBe(0.5);
  });
});
