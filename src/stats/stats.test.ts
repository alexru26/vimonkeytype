import { describe, expect, it } from "vitest";
import type { GroupId } from "@/skills/catalog";
import type { TaskRecord, TestConfig } from "@/tasks/session";
import {
  BEST_RUN,
  improvedSkills,
  longestPerfectRun,
  skillBests,
} from "./bests";
import {
  onlyCategory,
  pace,
  practicedCategories,
  skillTrends,
} from "./progress";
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

/** A test with a task of each time, after a first task that is left out. */
function timed(
  day: number,
  times: readonly number[],
  over: Partial<ResultRecord> = {},
  groups: readonly GroupId[] = ["word-motions"],
): ResultRecord {
  return record(day, 10, {
    tasks: [1, ...times].map((ms, i) => task({ task: i, ms, groups })),
    ...over,
  });
}

const run = (ms: number, n = BEST_RUN): number[] =>
  Array.from({ length: n }, () => ms);

describe("skillBests", () => {
  it("averages the fastest tasks in a row, across tests", () => {
    const half = BEST_RUN / 2;
    const bests = skillBests([
      timed(1, [...run(3000), ...run(1000, half)]),
      timed(2, [...run(2000, half), ...run(9000)]),
    ]);
    expect([...bests]).toEqual([["word-motions", 1500]]);
  });

  it("needs enough tasks, without the first of a test", () => {
    expect(skillBests([timed(1, run(1000, BEST_RUN - 1))]).size).toBe(0);
    // The first task took 1 ms, and is in no best.
    expect(skillBests([timed(1, run(1000))]).get("word-motions")).toBe(1000);
  });

  it("counts a task for each of its skills", () => {
    const both = ["delete-operator", "word-motions"] as const;
    const bests = skillBests([timed(1, run(1000), {}, both)]);
    expect(bests.get("delete-operator")).toBe(1000);
    expect(bests.get("word-motions")).toBe(1000);
  });
});

describe("improvedSkills", () => {
  it("names the skills with a new best, the most improved first", () => {
    const now = timed(3, []);
    const tasks = [
      ...timed(3, run(900)).tasks,
      ...timed(3, run(500), {}, ["join"]).tasks,
      ...timed(3, run(500), {}, ["macros"]).tasks,
      ...timed(3, run(2000), {}, ["search"]).tasks,
    ];
    const earlier = [
      timed(1, run(1000)),
      timed(2, run(1000), {}, ["join"]),
      timed(2, run(1000), {}, ["search"]),
    ];
    // Macros had no best to improve, and searching got slower.
    expect(improvedSkills(earlier, { ...now, tasks })).toEqual([
      "join",
      "word-motions",
    ]);
  });

  it("compares only tests with the same hints setting", () => {
    const hinted = timed(1, run(1000));
    const plain = timed(2, run(2000), { hints: false });
    const now = timed(3, run(1500), { hints: false });
    expect(improvedSkills([hinted, plain], now)).toEqual(["word-motions"]);
    expect(improvedSkills([hinted], now)).toEqual([]);
    expect(improvedSkills([], now)).toEqual([]);
  });
});

describe("longestPerfectRun", () => {
  it("counts tasks done with the fewest keys, across tests", () => {
    const perfect = task({ optimal: 3, keystrokes: 3 });
    const wasteful = task({ optimal: 3, keystrokes: 4 });
    expect(
      longestPerfectRun([
        record(1, 10, { tasks: [perfect, wasteful, perfect, perfect] }),
        record(2, 10, { tasks: [perfect, wasteful, perfect] }),
      ]),
    ).toBe(3);
    expect(longestPerfectRun([record(1, 10, { tasks: [wasteful] })])).toBe(0);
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

describe("a category's part of a test", () => {
  const mixed = record(1, 10, {
    groups: ["word-motions", "delete-operator", "join"],
    results: {
      ...record(1, 10).results,
      byGroup: (["word-motions", "delete-operator"] as const).map((group) => ({
        group,
        tasks: 2,
        efficiency: 0.5,
        msPerTask: 1500,
      })),
    },
    tasks: [
      task({ ms: 9000 }),
      task({ ms: 1000, groups: ["delete-operator", "word-motions"] }),
      task({
        ms: 2000,
        groups: ["delete-operator"],
        optimal: 3,
        keystrokes: 6,
        mistakes: 2,
      }),
    ],
  });

  it("has the scores of its own tasks alone", () => {
    const editing = onlyCategory(mixed, "editing");
    expect(editing).toMatchObject({
      date: mixed.date,
      groups: ["delete-operator", "join"],
      results: {
        tasks: 2,
        durationMs: 3000,
        keystrokes: 10,
        optimal: 5,
        efficiency: 0.5,
        msPerTask: 1500,
        mistakes: 2,
      },
    });
    expect(editing?.results.tasksPerMinute).toBeCloseTo(40);
    expect(editing?.results.byGroup.map((g) => g.group)).toEqual([
      "delete-operator",
    ]);
    // The task that used both is in both.
    expect(onlyCategory(mixed, "movement")?.results.tasks).toBe(2);
    expect(onlyCategory(mixed, "visual")).toBeNull();
  });

  it("is offered for the categories with tasks, in catalog order", () => {
    expect(practicedCategories([mixed]).map((c) => c.id)).toEqual([
      "movement",
      "editing",
    ]);
    expect(practicedCategories([])).toEqual([]);
  });
});
