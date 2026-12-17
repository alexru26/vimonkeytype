import { CATEGORIES, GROUPS, group, type GroupId } from "@/skills/catalog";
import { idleGroups, unmetPartners } from "@/tasks/edit";

/**
 * Says which selected groups make no tasks and what they need, or null.
 * Groups needing the same partners are named together.
 */
export function idleNotice(groups: readonly GroupId[]): string | null {
  const idle = idleGroups(groups);
  if (idle.length === 0) return null;
  const byNeed = new Map<string, GroupId[]>();
  for (const g of idle) {
    for (const set of unmetPartners(g, groups)) {
      const need = needOf(set);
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

/** A set of partners: their categories when it is the whole of those. */
function needOf(set: readonly GroupId[]): string {
  const whole = CATEGORIES.filter((c) => {
    const ids = GROUPS.filter((g) => g.category === c.id).map((g) => g.id);
    return ids.every((id) => set.includes(id));
  });
  const covered = whole.map((c) => c.id);
  if (set.every((id) => covered.includes(group(id).category))) {
    return `a ${listOf(
      whole.map((c) => c.name),
      "or",
    )} skill`;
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
