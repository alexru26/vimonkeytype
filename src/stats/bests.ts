/**
 * Personal bests: the most tasks per minute in each configuration, which is
 * the test and its size, the skills, the flavor, and whether hints showed.
 */
import { GROUPS, flavorGroups, type GroupId } from "@/skills/catalog";
import type { Flavor } from "@/vim";
import { testName, type ResultRecord } from "./record";

type Configured = Pick<ResultRecord, "test" | "groups" | "hints" | "flavor">;

/** The same for selections with the same skills in the flavor. */
export function skillsKey(groups: readonly GroupId[], flavor: Flavor): string {
  const usable = new Set(flavorGroups(groups, flavor));
  return GROUPS.filter((g) => usable.has(g.id))
    .map((g) => g.id)
    .join(" ");
}

export function configKey({ test, groups, hints, flavor }: Configured): string {
  return [testName(test), flavor, hints, skillsKey(groups, flavor)].join("|");
}

/** Whether `a` beats `b`: more tasks per minute, then fewer wasted keys. */
function beats(a: ResultRecord, b: ResultRecord): boolean {
  const speed = a.results.tasksPerMinute - b.results.tasksPerMinute;
  return speed === 0 ? a.results.efficiency > b.results.efficiency : speed > 0;
}

/** The best result of a configuration, and how many there are. */
export interface Best {
  readonly key: string;
  readonly record: ResultRecord;
  readonly tests: number;
}

/** The best of each configuration, the most practiced ones first. */
export function personalBests(records: readonly ResultRecord[]): Best[] {
  const byKey = new Map<string, Best>();
  for (const record of records) {
    const key = configKey(record);
    const best = byKey.get(key);
    byKey.set(key, {
      key,
      record: best && !beats(record, best.record) ? best.record : record,
      tests: (best?.tests ?? 0) + 1,
    });
  }
  return [...byKey.values()].sort((a, b) => b.tests - a.tests);
}

/** The best result so far in the configuration of `like`, or null. */
export function bestLike(
  records: readonly ResultRecord[],
  like: Configured,
): ResultRecord | null {
  const key = configKey(like);
  return (
    personalBests(records.filter((r) => configKey(r) === key))[0]?.record ??
    null
  );
}
