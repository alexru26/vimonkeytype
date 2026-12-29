/** How speed and efficiency change: within a test, and from test to test. */
import {
  CATEGORIES,
  GROUPS,
  group,
  type Category,
  type CategoryId,
  type GroupId,
} from "@/skills/catalog";
import type { TaskRecord } from "@/tasks/session";
import type { ResultRecord } from "./record";

/** Speed and efficiency over a few tasks in a row. */
export interface PacePoint {
  /** When the last of them ended, from the start of the test. */
  readonly ms: number;
  readonly tasksPerMinute: number;
  readonly efficiency: number;
}

/** How many tasks each point of a pace covers, once there are as many. */
export const PACE_WINDOW = 5;
/** Fewer tasks than this say little: one quick task looks like a record. */
const PACE_START = 3;

function total(
  tasks: readonly TaskRecord[],
  of: "ms" | "optimal" | "keystrokes" | "mistakes",
): number {
  return tasks.reduce((sum, task) => sum + task[of], 0);
}

/** Optimal keys over typed keys, from 0 to 1. */
export function efficiencyOf(tasks: readonly TaskRecord[]): number {
  const typed = total(tasks, "keystrokes");
  return typed === 0 ? 0 : Math.min(1, total(tasks, "optimal") / typed);
}

/** Speed and efficiency through a test, over the last few tasks each time. */
export function pace(tasks: readonly TaskRecord[]): PacePoint[] {
  const points: PacePoint[] = [];
  let elapsed = 0;
  tasks.forEach((task, i) => {
    elapsed += task.ms;
    if (i + 1 < PACE_START) return;
    const recent = tasks.slice(Math.max(0, i + 1 - PACE_WINDOW), i + 1);
    const ms = total(recent, "ms");
    if (ms === 0) return;
    points.push({
      ms: elapsed,
      tasksPerMinute: (recent.length / ms) * 60_000,
      efficiency: efficiencyOf(recent),
    });
  });
  return points;
}

/** One test's share of a skill. */
export interface TrendPoint {
  readonly date: string;
  readonly tasks: number;
  readonly efficiency: number;
  readonly msPerTask: number;
}

export interface Averages {
  readonly efficiency: number;
  readonly msPerTask: number;
}

/** How a skill went, test by test. */
export interface SkillTrend {
  readonly group: GroupId;
  readonly tasks: number;
  readonly points: readonly TrendPoint[];
  /** Over the last tests, and over as many before those. */
  readonly recent: Averages;
  /** Null while there are too few tests to compare. */
  readonly earlier: Averages | null;
}

/** The most tests on each side of a comparison, and the fewest. */
const MOST_COMPARED = 10;
const FEWEST_COMPARED = 2;

function averages(tasks: readonly TaskRecord[]): Averages {
  return {
    efficiency: efficiencyOf(tasks),
    msPerTask: total(tasks, "ms") / tasks.length,
  };
}

/** The categories the tasks of `records` used, in catalog order. */
export function practicedCategories(
  records: readonly ResultRecord[],
): Category[] {
  const used = new Set(
    records.flatMap((r) =>
      r.tasks.flatMap((t) => t.groups.map((id) => group(id).category)),
    ),
  );
  return CATEGORIES.filter((c) => used.has(c.id));
}

/**
 * A test as if it only had its tasks that used a skill of the category, or
 * null when there are none. A task that used several categories is in each.
 * Its `groups` stay the whole selection it was started with.
 */
export function onlyCategory(
  record: ResultRecord,
  category: CategoryId,
): ResultRecord | null {
  const inCategory = (id: GroupId): boolean => group(id).category === category;
  const tasks = record.tasks.filter((t) => t.groups.some(inCategory));
  if (tasks.length === 0) return null;
  const durationMs = total(tasks, "ms");
  return {
    ...record,
    tasks,
    results: {
      tasks: tasks.length,
      durationMs,
      tasksPerMinute: durationMs > 0 ? tasks.length / (durationMs / 60_000) : 0,
      efficiency: efficiencyOf(tasks),
      keystrokes: total(tasks, "keystrokes"),
      optimal: total(tasks, "optimal"),
      msPerTask: durationMs / tasks.length,
      mistakes: total(tasks, "mistakes"),
      byGroup: record.results.byGroup.filter((g) => inCategory(g.group)),
    },
  };
}

/** The trend of each skill in `records` (oldest first), in catalog order. */
export function skillTrends(records: readonly ResultRecord[]): SkillTrend[] {
  const byGroup = new Map<GroupId, { date: string; tasks: TaskRecord[] }[]>();
  for (const { date, tasks } of records) {
    const mine = new Map<GroupId, TaskRecord[]>();
    for (const task of tasks) {
      for (const id of new Set(task.groups)) {
        const list = mine.get(id);
        if (list) list.push(task);
        else mine.set(id, [task]);
      }
    }
    for (const [id, list] of mine) {
      const tests = byGroup.get(id);
      if (tests) tests.push({ date, tasks: list });
      else byGroup.set(id, [{ date, tasks: list }]);
    }
  }
  return GROUPS.flatMap(({ id }) => {
    const tests = byGroup.get(id);
    if (!tests) return [];
    const half = Math.min(MOST_COMPARED, Math.floor(tests.length / 2));
    const compared = half >= FEWEST_COMPARED;
    const recent = tests.slice(compared ? -half : -MOST_COMPARED);
    const earlier = compared ? tests.slice(-2 * half, -half) : [];
    return {
      group: id,
      tasks: tests.reduce((n, t) => n + t.tasks.length, 0),
      points: tests.map((t) => ({
        date: t.date,
        tasks: t.tasks.length,
        ...averages(t.tasks),
      })),
      recent: averages(recent.flatMap((t) => t.tasks)),
      earlier: compared ? averages(earlier.flatMap((t) => t.tasks)) : null,
    };
  });
}
