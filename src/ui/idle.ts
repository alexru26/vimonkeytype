import {
  CATEGORIES,
  GROUPS,
  flavorGroups,
  group,
  type CategoryId,
  type GroupId,
} from "@/skills/catalog";
import { idleGroups, unmetPartners } from "@/tasks/edit";
import type { Flavor } from "@/vim";

/**
 * Says which selected groups make no tasks and what they need, or null.
 * Groups needing the same partners are named together. Groups the flavor
 * does not have are left out, as tests leave them out.
 */
export function idleNotice(
  selected: readonly GroupId[],
  flavor: Flavor = "neovim",
): string | null {
  const groups = flavorGroups(selected, flavor);
  const idle = idleGroups(groups);
  if (idle.length === 0) return null;
  const byNeed = new Map<string, GroupId[]>();
  for (const g of idle) {
    for (const set of unmetPartners(g, groups)) {
      const need = needOf(flavorGroups(set, flavor), g);
      byNeed.set(need, [...(byNeed.get(need) ?? []), g]);
    }
  }
  return [...byNeed]
    .map(([need, list]) => {
      const names = list.map((g) => group(g).name);
      const verb = list.length > 1 ? "need" : "needs";
      return `${listOf(names, "and")} ${verb} ${need} too`;
    })
    .join(". ");
}

/**
 * A set of partners of `idle`: their categories when it is all, or nearly
 * all, of those, apart from `idle` itself ("another movement skill", "a
 * movement skill other than marks and jumplist"); otherwise the groups.
 */
function needOf(set: readonly GroupId[], idle: GroupId): string {
  const left = (c: CategoryId) =>
    GROUPS.filter(
      (g) => g.category === c && !set.includes(g.id) && g.id !== idle,
    );
  const counted = CATEGORIES.filter((c) => {
    const taken = set.filter((id) => group(id).category === c.id).length;
    return 2 * left(c.id).length < taken;
  });
  const covered = counted.map((c) => c.id);
  if (set.every((id) => covered.includes(group(id).category))) {
    const other = covered.includes(group(idle).category);
    const except = covered.flatMap(left).map((g) => g.name);
    const skill = `${other ? "another" : "a"} ${listOf(
      counted.map((c) => c.name),
      "or",
    )} skill`;
    return except.length > 0
      ? `${skill} other than ${listOf(except, "or")}`
      : skill;
  }
  return listOf(
    set.map((g) => group(g).name),
    "or",
  );
}

function listOf(items: readonly string[], joiner: string): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${joiner} ${items.at(-1) ?? ""}`;
}
