/**
 * Personal bests that carry over between tests, whatever their settings: how
 * fast each skill has gone, and how long tasks stayed perfect.
 */
import type { GroupId } from "@/skills/catalog";
import type { ResultRecord } from "./record";

/** How many tasks in a row a skill's best covers. One alone may be easy. */
export const BEST_RUN = 10;

/**
 * The fastest average time per task, in ms, over `BEST_RUN` tasks in a row
 * with each skill. `records` are oldest first, and a run may span tests.
 */
export function skillBests(
  records: readonly ResultRecord[],
): ReadonlyMap<GroupId, number> {
  const times = new Map<GroupId, number[]>();
  for (const { tasks } of records) {
    for (const { task, ms, groups } of tasks) {
      // The clock starts at a test's first key, so the first task's time
      // leaves out finding out what to do.
      if (task === 0) continue;
      for (const id of new Set(groups)) {
        const mine = times.get(id);
        if (mine) mine.push(ms);
        else times.set(id, [ms]);
      }
    }
  }
  const bests = new Map<GroupId, number>();
  for (const [id, all] of times) {
    for (let end = BEST_RUN; end <= all.length; end++) {
      const run = all.slice(end - BEST_RUN, end);
      const average = run.reduce((sum, ms) => sum + ms, 0) / BEST_RUN;
      bests.set(id, Math.min(average, bests.get(id) ?? Infinity));
    }
  }
  return bests;
}

/**
 * The skills whose best `record` improved, the biggest improvement first.
 * Only tests with the same hints setting count, and a first best is none to
 * improve.
 */
export function improvedSkills(
  earlier: readonly ResultRecord[],
  record: ResultRecord,
): GroupId[] {
  const alike = earlier.filter((r) => r.hints === record.hints);
  const before = skillBests(alike);
  return [...skillBests([...alike, record])]
    .map(([id, ms]) => ({ id, ratio: ms / (before.get(id) ?? 0) }))
    .filter(({ ratio }) => ratio < 1)
    .sort((a, b) => a.ratio - b.ratio)
    .map(({ id }) => id);
}

/** The most tasks in a row done with the fewest keys, across tests. */
export function longestPerfectRun(records: readonly ResultRecord[]): number {
  let run = 0;
  let longest = 0;
  for (const { optimal, keystrokes } of records.flatMap((r) => r.tasks)) {
    run = keystrokes <= optimal ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}
