/** Finished tests as they are stored, and reading them back safely. */
import { SOURCES, type SourceId } from "@/content/sources";
import { isGroupId, type GroupId } from "@/skills/catalog";
import {
  GOAL_PRESETS,
  type GroupResult,
  type Results,
  type TaskRecord,
  type TestConfig,
} from "@/tasks/session";
import type { Flavor } from "@/vim";

/** One finished test as stored. */
export interface ResultRecord {
  /** The record's own schema version. */
  readonly schema: 1;
  /** When the test ended, as an ISO 8601 string. */
  readonly date: string;
  readonly test: TestConfig;
  readonly groups: readonly GroupId[];
  readonly hints: boolean;
  readonly flavor: Flavor;
  /** Where its texts came from. Missing in records from before the choice. */
  readonly sources?: readonly SourceId[];
  readonly results: Results;
  readonly tasks: readonly TaskRecord[];
}

const TASK_KINDS: ReadonlySet<unknown> = new Set<TaskRecord["kind"]>([
  "move",
  "trip",
  "select",
  "edit",
]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isCount(value: unknown): value is number {
  return isAmount(value) && Number.isInteger(value);
}

/** The known groups in a stored list. A later version may have others. */
function readGroups(value: unknown): GroupId[] | null {
  return Array.isArray(value) ? value.filter(isGroupId) : null;
}

/** A test's settings, or null when they make no test. */
export function readTest(value: unknown): TestConfig | null {
  if (!isRecord(value)) return null;
  const { mode, kind, seconds, count } = value;
  if (mode === "unlimited") return { mode };
  if (mode === "time")
    return isCount(seconds) && seconds > 0 ? { mode, seconds } : null;
  if (mode !== "goal" || !isCount(count) || count === 0) return null;
  if (kind === "tasks") return { mode, kind, count };
  const size = GOAL_PRESETS.find((n) => n === count);
  return kind === "document" && size ? { mode, kind, count: size } : null;
}

function readTask(value: unknown): TaskRecord | null {
  if (!isRecord(value)) return null;
  const { task, kind, optimal, keystrokes, ms, mistakes } = value;
  const groups = readGroups(value.groups);
  return isCount(task) &&
    TASK_KINDS.has(kind) &&
    isCount(optimal) &&
    isCount(keystrokes) &&
    isAmount(ms) &&
    isCount(mistakes) &&
    groups
    ? {
        task,
        kind: kind as TaskRecord["kind"],
        optimal,
        keystrokes,
        ms,
        groups,
        mistakes,
      }
    : null;
}

function readGroupResult(value: unknown): GroupResult | null {
  if (!isRecord(value)) return null;
  const { group, tasks, efficiency, msPerTask } = value;
  return isGroupId(group) &&
    isCount(tasks) &&
    isAmount(efficiency) &&
    isAmount(msPerTask)
    ? { group, tasks, efficiency, msPerTask }
    : null;
}

function readResults(value: unknown): Results | null {
  if (!isRecord(value) || !Array.isArray(value.byGroup)) return null;
  const { tasks, durationMs, tasksPerMinute, efficiency } = value;
  const { keystrokes, optimal, msPerTask, mistakes } = value;
  if (
    !isCount(tasks) ||
    !isAmount(durationMs) ||
    !isAmount(tasksPerMinute) ||
    !isAmount(efficiency) ||
    !isCount(keystrokes) ||
    !isCount(optimal) ||
    !isAmount(msPerTask) ||
    !isCount(mistakes)
  )
    return null;
  return {
    tasks,
    durationMs,
    tasksPerMinute,
    efficiency,
    keystrokes,
    optimal,
    msPerTask,
    mistakes,
    byGroup: value.byGroup.map(readGroupResult).filter((g) => g !== null),
  };
}

/** Reads a stored result, or null for one that cannot be read. */
export function readRecord(value: unknown): ResultRecord | null {
  if (!isRecord(value) || value.schema !== 1) return null;
  const { date, hints, flavor, sources, tasks } = value;
  const test = readTest(value.test);
  const groups = readGroups(value.groups);
  const results = readResults(value.results);
  if (
    typeof date !== "string" ||
    Number.isNaN(Date.parse(date)) ||
    typeof hints !== "boolean" ||
    (flavor !== "neovim" && flavor !== "vim") ||
    !test ||
    !groups ||
    !results ||
    !Array.isArray(tasks)
  )
    return null;
  const read = tasks.map(readTask);
  if (read.includes(null)) return null;
  return {
    schema: 1,
    date: new Date(date).toISOString(),
    test,
    groups,
    hints,
    flavor,
    ...(Array.isArray(sources) && {
      sources: SOURCES.map((s) => s.id).filter((id) => sources.includes(id)),
    }),
    results,
    tasks: read.filter((t) => t !== null),
  };
}

/** The stored results that can be read, oldest first. */
export function readRecords(values: readonly unknown[]): ResultRecord[] {
  return values
    .map(readRecord)
    .filter((r) => r !== null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** A test's name: "time 30", "goal 25" or "document 10". */
export function testName(test: TestConfig): string {
  if (test.mode === "time") return `time ${test.seconds}`;
  if (test.mode === "unlimited") return "unlimited";
  return `${test.kind === "document" ? "document" : "goal"} ${test.count}`;
}
